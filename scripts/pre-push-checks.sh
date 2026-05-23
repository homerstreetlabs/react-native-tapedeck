#!/usr/bin/env bash
#
# Pre-push static checks for native-build foot-guns that don't surface
# in `yarn typecheck` or `yarn lint` but break iOS / Android CI.
#
# This catches the 80% of failures that have wasted CI minutes recently:
#   - Stale package-name imports after the rename
#   - Swift `@objc public` classes that conform to Obj-C-incompatible
#     protocols (which would fail in the auto-generated bridging header)
#   - `setX:` Swift methods that collide with UIView property setters
#   - `.mm` files that import a Swift bridge header for a wrong pod name
#   - Lingering merge-conflict markers
#   - `RCT_NEW_ARCH_ENABLED=1` example-app drift
#
# Usage:
#   bash scripts/pre-push-checks.sh
#
# Exit codes:
#   0 — all checks passed
#   1 — at least one check failed (push should be blocked)
set -euo pipefail

cd "$(dirname "$0")/.."

errors=0
warn() {
  echo "  ⚠  $1" >&2
}
fail() {
  echo "  ✖  $1" >&2
  errors=$((errors + 1))
}
section() {
  echo
  echo "▶ $1"
}

pkg_name=$(node -p "require('./package.json').name" 2>/dev/null || echo "react-native-audio-player")
# Strip npm scope (@org/) — the podspec name (and hence the Swift bridge
# header filename) is unscoped even when the npm package is scoped.
pkg_name_unscoped="${pkg_name##*/}"
swift_header_underscore="${pkg_name_unscoped//-/_}-Swift.h"

section "1. Merge-conflict markers"
if grep -rn "<<<<<<<\|>>>>>>> " \
    --include="*.ts" --include="*.tsx" --include="*.js" --include="*.jsx" \
    --include="*.kt" --include="*.swift" --include="*.mm" --include="*.m" --include="*.h" \
    --include="*.json" --include="*.podspec" --include="*.gradle" --include="*.yaml" --include="*.yml" \
    --include="*.md" \
    . 2>/dev/null \
    | grep -v node_modules | grep -v "^\.git/" | grep -v "\.yarn/releases" | grep -v "\.claude/worktrees" >&2 ; then
  fail "Found merge-conflict markers above"
else
  echo "  ✓ no markers"
fi

section "2. Stale package-name references in source (warning only)"
old_names_pattern='react_native_track_player\|react-native-track-player'
# Allow:
#   - doc-link references to upstream (doublesymmetry.github.io/react-native-track-player)
#   - Apache-2.0 modification notices (// Modified … for react-native-track-player: …)
#   - upstream-original comment headers in vendored files (// react-native-track-player)
stale=$(grep -rn "$old_names_pattern" \
    --include="*.ts" --include="*.tsx" --include="*.js" --include="*.kt" \
    --include="*.swift" --include="*.mm" --include="*.m" --include="*.h" \
    --include="*.podspec" --include="*.gradle" \
    src/ ios/ android/src/main/java/com/doublesymmetry/trackplayer example/ web/ react-native-audio-player.podspec 2>/dev/null \
    | grep -v "doublesymmetry\.github\.io" \
    | grep -v "Modified.*for react-native-track-player" \
    | grep -v "^[^:]*//[[:space:]]*react-native-track-player[[:space:]]*$" || true)
if [ -n "$stale" ]; then
  echo "$stale" >&2
  warn "stale package-name references above — confirm each is intentional (e.g., HTML element id, historical artifact). Not a hard fail."
else
  echo "  ✓ no stale refs"
fi

section "3. .mm files import the right Swift bridge header"
expected_swift_header_pattern="${pkg_name_unscoped//-/_}-Swift\.h"
mm_files=$(find ios -name "*.mm" 2>/dev/null || true)
for f in $mm_files; do
  if grep -q "Swift\.h" "$f" 2>/dev/null; then
    if ! grep -q "$expected_swift_header_pattern" "$f" 2>/dev/null; then
      fail "$f imports a Swift bridge header but not '$swift_header_underscore'"
    fi
  fi
done
[ "$errors" -eq 0 ] && echo "  ✓ all .mm Swift-header imports match pod name"

section "4. @objc public Swift classes with non-NSObject protocol conformance"
# Heuristic: any @objc public class that conforms to a protocol that isn't
# NSObject / NSCopying / NSCoding / NSSecureCoding is suspect — the Swift
# header may declare it without #import-ing the protocol's framework.
# Match: "@objc … class Foo: NSObject, AVSomething" — flag for review.
swift_files=$(find ios -name "*.swift" 2>/dev/null || true)
suspect=0
for f in $swift_files; do
  matches=$(grep -nE "@objc[^@]*public[^@]*class[^:]*:[^,{]*NSObject[^{]*," "$f" 2>/dev/null || true)
  if [ -n "$matches" ]; then
    while IFS= read -r line; do
      # Extract the comma-separated protocol list after `NSObject,`
      protocols=$(echo "$line" | sed -E 's/.*NSObject,[[:space:]]*//;s/\{.*$//' | tr -d ' ')
      # Whitelist the harmless ones
      stripped=$(echo "$protocols" | sed -E 's/(NSCopying|NSCoding|NSSecureCoding|NSCacheDelegate|,)//g' | tr -d ' ')
      if [ -n "$stripped" ]; then
        warn "$f:${line%%:*}  '@objc public class … : NSObject, $protocols' — confirm bridging header can resolve"
        suspect=$((suspect + 1))
      fi
    done <<< "$matches"
  fi
done
if [ "$suspect" -eq 0 ]; then
  echo "  ✓ no risky @objc public conformances"
else
  echo "  ($suspect items above; not a hard fail — confirm each can be reached without AVFoundation/etc. in bridging header)"
fi

section "5. Swift @objc setX(_:) collisions with UIView properties"
# UIView already exposes Obj-C selectors for these properties; declaring
# @objc func setX(_:) on a UIView subclass collides at compile time.
uiview_props='setTintColor|setBackgroundColor|setBounds|setFrame|setHidden|setOpaque|setAlpha|setClipsToBounds|setUserInteractionEnabled|setContentMode|setLayer|setIsAccessibilityElement'
collisions=$(grep -rEn "@objc[^@]*func[[:space:]]+($uiview_props)\(" ios/ 2>/dev/null || true)
if [ -n "$collisions" ]; then
  echo "$collisions" >&2
  fail "Above @objc methods collide with UIView property setters — override the property instead"
else
  echo "  ✓ no UIView selector collisions"
fi

section "6. Example app new-arch flags still on"
ios_flag=$(grep -c "ENV\['RCT_NEW_ARCH_ENABLED'\] = '1'" example/ios/Podfile 2>/dev/null || echo "0")
android_flag=$(grep -c "newArchEnabled=true" example/android/gradle.properties 2>/dev/null || echo "0")
if [ "$ios_flag" -lt 1 ]; then
  fail "example/ios/Podfile is missing RCT_NEW_ARCH_ENABLED=1"
fi
if [ "$android_flag" -lt 1 ]; then
  fail "example/android/gradle.properties is missing newArchEnabled=true"
fi
[ "$errors" -eq 0 ] && echo "  ✓ both platforms still on new arch"

section "7. yarn typecheck / lint / test / build (root)"
yarn typecheck >/dev/null 2>&1 || fail "yarn typecheck failed"
yarn lint >/dev/null 2>&1 || fail "yarn lint failed"
yarn test --silent >/dev/null 2>&1 || fail "yarn test failed"
yarn build >/dev/null 2>&1 || fail "yarn build failed"
[ "$errors" -eq 0 ] && echo "  ✓ all four green"

section "8. example lint (catches no-void etc. that bit C2)"
# We deliberately skip `yarn example typecheck` — it's pre-existing
# broken on main because the example workspace doesn't pin @types/jest
# and tsc walks up to `src/__tests__/*.test.ts`. CI passes because of
# how `yarn example install --frozen-lockfile` resolves there.
# Lint catches real issues (e.g., the no-void warnings on CastPanel.tsx
# that broke C2 CI).
#
# We invoke the ROOT-pinned eslint binary instead of `yarn example lint`
# because `yarn lint` in the example workspace resolves `eslint` from
# the system PATH first (which can be a globally-installed v10 on dev
# machines, incompatible with the example's v9-flavoured config).
if [ -d example/node_modules ] && [ -x node_modules/.bin/eslint ]; then
  (cd example && ../node_modules/.bin/eslint src --max-warnings=0 >/dev/null 2>&1) \
    || fail "example lint failed (run 'cd example && ../node_modules/.bin/eslint src' to debug)"
  [ "$errors" -eq 0 ] && echo "  ✓ example lint green"
else
  warn "example/node_modules or root eslint missing — run 'yarn install && yarn example install', then re-run this script"
fi

echo
if [ "$errors" -eq 0 ]; then
  echo "✓ All pre-push checks passed."
  exit 0
else
  echo "✖ $errors pre-push check(s) failed. Fix above before pushing."
  exit 1
fi

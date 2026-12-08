# Car browsing

These functions publish a browse tree to Android Auto and CarPlay. For setup
and platform details, see the
[Android Auto](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/integration/android-auto.md)
and [CarPlay](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/integration/carplay.md)
guides. On web these functions do nothing.

## `setBrowseTree(rootId, resolver, options)`

Registers the browse tree. The car asks for the children of a node, and
`resolver` answers with them. The first call the resolver gets is for
`rootId`. Call `setBrowseTree` again with the same `rootId` to refresh the
lists the car shows.

When a playable item is tapped, the player sends
[`RemotePlayId`](../events.md#remoteplayid) with the item's `id` and `extras`.

**Returns:** `Promise<void>`

| Param    | Type     | Description |
| -------- | -------- | ----------- |
| rootId   | `string` | Id of the root node |
| resolver | `(parentId, query?) => Promise` | Resolves with the children of `parentId` as `BrowseNode[]`, or with a `BrowseMessage` that CarPlay shows in place of a list. For a search, `parentId` is `"search:<query>"` and `query` is the search text. A resolver that throws answers with an empty list. |
| options.childrenStyle | `BrowseChildrenStyle` | Layout of the root's children. Android Auto only. |

### `BrowseNode`

| Field    | Type      | Description |
| -------- | --------- | ----------- |
| id       | `string`  | Stable id. The resolver gets it as `parentId`, and `RemotePlayId` carries it. |
| title    | `string`  | First line |
| subtitle | `string`  | Optional second line |
| iconUrl  | `string`  | Optional artwork URL that the car can download |
| playable | `boolean` | Tapping the item starts playback |
| browsable | `boolean` | The item has children |
| childrenStyle | `BrowseChildrenStyle` | Layout of this node's children. Only used on a browsable node. Android Auto only. |
| extras   | `object`  | Optional JSON data that `RemotePlayId` hands back when the item is tapped |

### `BrowseChildrenStyle`

`{ browsable?: 'list' | 'grid'; playable?: 'list' | 'grid' }`

Lays out a node's children as a list or a grid on Android Auto. `browsable`
applies to children that are folders, and `playable` to children that play.
A kind you leave out gets the car's default. CarPlay ignores this setting.

The style is saved with the browse tree, so Android Auto uses it on a cold
start too, before JS runs.

```ts
await TrackPlayer.setBrowseTree('root', resolveBrowse, {
  childrenStyle: { browsable: 'grid' },
});

// In the resolver:
return [
  {
    id: 'albums',
    title: 'Albums',
    browsable: true,
    playable: false,
    childrenStyle: { browsable: 'grid', playable: 'list' },
  },
];
```

## `clearBrowseTree()`

Removes the browse tree and the saved copy of it. Playback is not affected.

**Returns:** `Promise<void>`

## `getBrowseTreeInfo()`

Tells what the device has saved from the last `setBrowseTree` call. The car
uses this saved tree before JS registers its resolver.

**Returns:** `Promise<BrowseTreeInfo>`

| Field            | Type      | Description |
| ---------------- | --------- | ----------- |
| hasPersistedTree | `boolean` | A root id is saved |
| rootId           | `string`  | The saved root id, when there is one |
| publishCount     | `number`  | How many times `setBrowseTree` has published this root id, counted across launches. It starts again at 1 when the root id changes. |

## `setCarPlayTabs(tabs)`

Shows tabs at the top of CarPlay. iOS only; it rejects on Android. See the
[CarPlay guide](https://github.com/homerstreetlabs/react-native-tapedeck/blob/main/docs/integration/carplay.md).

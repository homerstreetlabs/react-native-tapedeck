package com.homerstreetlabs.tapedeck.utils

/**
 * Repairs stream metadata that was sent as Windows-1252 but decoded as
 * ISO-8859-1.
 *
 * Media3 decodes ICY metadata that is not valid UTF-8 as ISO-8859-1. Many
 * stations actually send Windows-1252, whose 0x80–0x9F range holds
 * punctuation (curly quotes, dashes, the euro sign) where ISO-8859-1 has
 * invisible C1 control characters, so titles reach the UI with those
 * characters missing.
 *
 * [repair] only changes a string that looks like that mis-decode: at
 * least one character in U+0080–U+009F and every character at or below
 * U+00FF. Those C1 characters are mapped through [TABLE]; the five byte
 * values Windows-1252 leaves undefined (0x81, 0x8D, 0x8F, 0x90, 0x9D)
 * stay as they are. Any other string, including all properly decoded
 * text with characters above U+00FF, is returned unchanged, so applying
 * it twice is harmless.
 */
object Cp1252 {
    /** Windows-1252 characters for bytes 0x80–0x9F; 0 marks an undefined byte. */
    private val TABLE = charArrayOf(
        '\u20AC', // 0x80 €
        '\u0000', // 0x81 undefined
        '\u201A', // 0x82 ‚
        '\u0192', // 0x83 ƒ
        '\u201E', // 0x84 „
        '\u2026', // 0x85 …
        '\u2020', // 0x86 †
        '\u2021', // 0x87 ‡
        '\u02C6', // 0x88 ˆ
        '\u2030', // 0x89 ‰
        '\u0160', // 0x8A Š
        '\u2039', // 0x8B ‹
        '\u0152', // 0x8C Œ
        '\u0000', // 0x8D undefined
        '\u017D', // 0x8E Ž
        '\u0000', // 0x8F undefined
        '\u0000', // 0x90 undefined
        '\u2018', // 0x91 ‘
        '\u2019', // 0x92 ’
        '\u201C', // 0x93 “
        '\u201D', // 0x94 ”
        '\u2022', // 0x95 •
        '\u2013', // 0x96 –
        '\u2014', // 0x97 —
        '\u02DC', // 0x98 ˜
        '\u2122', // 0x99 ™
        '\u0161', // 0x9A š
        '\u203A', // 0x9B ›
        '\u0153', // 0x9C œ
        '\u0000', // 0x9D undefined
        '\u017E', // 0x9E ž
        '\u0178', // 0x9F Ÿ
    )

    @JvmStatic
    fun repair(value: String?): String? {
        if (value == null) return null
        var hasC1 = false
        for (c in value) {
            if (c > '\u00FF') return value
            if (c in '\u0080'..'\u009F') hasC1 = true
        }
        if (!hasC1) return value
        val out = StringBuilder(value.length)
        for (c in value) {
            if (c in '\u0080'..'\u009F') {
                val mapped = TABLE[c.code - 0x80]
                out.append(if (mapped == '\u0000') c else mapped)
            } else {
                out.append(c)
            }
        }
        return out.toString()
    }
}

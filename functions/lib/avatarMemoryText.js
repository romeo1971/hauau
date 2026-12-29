"use strict";
Object.defineProperty(exports, "__esModule", { value: true });
exports.decodeMemoryText = decodeMemoryText;
const https_1 = require("firebase-functions/v2/https");
function invalid() {
    throw new https_1.HttpsError('invalid-argument', 'Unsupported text file.');
}
const windows = new TextDecoder('windows-1252');
const ignored = new Set(['fonttbl', 'colortbl', 'stylesheet', 'info', 'generator', 'pict', 'object', 'objdata',
    'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf', 'fldinst', 'datafield',
    'listtable', 'listoverridetable', 'rsidtbl', 'filetbl', 'xmlnstbl', 'themedata', 'datastore', 'nonshppict',
    'shppict', 'shp', 'annotation', 'atnauthor', 'atnid', 'pntext', 'listtext', 'revtbl']);
const words = new Map(Object.entries({ par: '\n', line: '\n', tab: '\t', cell: '\t', row: '\n', page: '\n',
    endash: '–', emdash: '—', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”' }));
// Read visible RTF body text only. Each group inherits its own destination,
// hidden flag and Unicode fallback count. Never interpret objects or fields.
function richText(source) {
    const command = /([a-zA-Z]{1,32})(-?[0-9]{1,10})? ?/y;
    const literal = /[^{}\\\r\n]+/y;
    let state = { skip: false, hidden: false, uc: 1 };
    const stack = [];
    let pos = 0, fallback = 0, tail = '';
    const pieces = [];
    const append = (text) => {
        if (state.skip || state.hidden)
            return;
        const skip = Math.min(fallback, text.length);
        fallback -= skip;
        tail += text.slice(skip);
        if (tail.length >= 4096) {
            pieces.push(tail);
            tail = '';
        }
    };
    while (pos < source.length) {
        const char = source[pos++];
        if (char === '{') {
            if (stack.length >= 256)
                invalid();
            stack.push(state);
            state = { ...state };
            fallback = 0;
        }
        else if (char === '}') {
            if (!stack.length)
                invalid();
            state = stack.pop();
            fallback = 0;
            if (!stack.length && pos !== source.length)
                invalid();
        }
        else if (char === '\\') {
            const symbol = source[pos];
            if (symbol === "'") {
                const hex = source.slice(pos + 1, pos + 3);
                if (!/^[a-f0-9]{2}$/i.test(hex))
                    invalid();
                append(windows.decode(Uint8Array.of(parseInt(hex, 16))));
                pos += 3;
            }
            else if (symbol && !/[a-zA-Z]/.test(symbol)) {
                pos++;
                if (symbol === '*')
                    state.skip = true;
                else if ('{}\\'.includes(symbol))
                    append(symbol);
                else if (symbol === '~')
                    append(' ');
                else if (symbol === '_')
                    append('-');
                else if (symbol === '\n' || symbol === '\r')
                    append('\n');
            }
            else {
                command.lastIndex = pos;
                const part = command.exec(source);
                if (!part || /[a-zA-Z0-9]/.test(source[command.lastIndex] || '') && !part[0].endsWith(' ') && !part[2])
                    invalid();
                pos = command.lastIndex;
                const word = part[1], n = Number(part[2]);
                if (ignored.has(word))
                    state.skip = true;
                if (word === 'bin' || word === 'mac' || word === 'pc' || word === 'pca' || word === 'ansicpg' && n !== 1252)
                    invalid();
                if (word === 'v')
                    state.hidden = n !== 0;
                if (word === 'plain')
                    state.hidden = false;
                if (word === 'uc') {
                    if (!(n >= 0 && n <= 255))
                        invalid();
                    state.uc = n;
                }
                else if (word === 'u') {
                    if (!(n >= -32768 && n <= 65535))
                        invalid();
                    fallback = 0;
                    append(String.fromCharCode(n));
                    fallback = state.uc;
                }
                else if (words.has(word))
                    append(words.get(word));
            }
        }
        else if (char !== '\r' && char !== '\n') {
            literal.lastIndex = pos - 1;
            const text = literal.exec(source);
            if (!text)
                invalid();
            pos = literal.lastIndex;
            append(text[0]);
        }
    }
    if (stack.length)
        invalid();
    pieces.push(tail);
    return pieces.join('');
}
function decodeMemoryText(bytes, path) {
    const encoding = bytes[0] === 255 && bytes[1] === 254 ? 'utf-16le' :
        bytes[0] === 254 && bytes[1] === 255 ? 'utf-16be' : 'utf-8';
    let text;
    try {
        text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
    }
    catch (_a) {
        if (encoding !== 'utf-8' || bytes.subarray(0, 3).toString('hex') === 'efbbbf')
            invalid();
        text = windows.decode(bytes);
    }
    if (/^\s*\{\\rtf1\b/i.test(text))
        text = richText(text.trim());
    else if (/\.rtf(?:\.txt)?$/i.test(path) || /^\s*(?:\{\\rtf|%PDF-)/i.test(text))
        invalid();
    if (/[\u0000-\u0008\u000e-\u001f\u007f-\u009f\ud800-\udfff]/u.test(text))
        invalid();
    return text;
}
//# sourceMappingURL=avatarMemoryText.js.map
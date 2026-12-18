// ==========================================
// TRP3 DATA CORE
// LibSerialize token codec plus the token
// stream -> profile object parser.
// ==========================================

(function () {
    const TRP3 = window.TRP3 = window.TRP3 || {};

    // ---------------------------------------------------------------------
    // LIB-SERIALIZE ENCODER / DECODER
    // ---------------------------------------------------------------------

    // Splits a LibSerialize byte stream into a token list of strings + numbers.
    function extractLibSerializeTokens(uint8Array) {
        const tokens = [];
        const decoder = new TextDecoder('utf-8');
        let i = 0;
        while (i < uint8Array.length) {
            const byte = uint8Array[i];
            let len = 0, headerSize = 0, isString = false;

            if (byte >= 0x40 && byte <= 0x57) {
                len = byte - 0x40;
                headerSize = 1;
                isString = true;
            } else if (byte === 0x58 && i + 1 < uint8Array.length) {
                len = uint8Array[i + 1];
                headerSize = 2;
                isString = true;
            } else if (byte === 0x59 && i + 2 < uint8Array.length) {
                len = (uint8Array[i + 1] << 8) | uint8Array[i + 2];
                headerSize = 3;
                isString = true;
            } else if (byte === 0x5A && i + 3 < uint8Array.length) {
                len = (uint8Array[i + 1] << 16) | (uint8Array[i + 2] << 8) | uint8Array[i + 3];
                headerSize = 4;
                isString = true;
            }

            if (isString && len > 0 && i + headerSize + len <= uint8Array.length) {
                try {
                    const strBytes = uint8Array.slice(i + headerSize, i + headerSize + len);
                    tokens.push(decoder.decode(strBytes));
                } catch (e) {}
                i += headerSize + len;
            } else if (isString && len === 0) {
                tokens.push("");
                i += headerSize;
            } else {
                tokens.push(byte);
                i++;
            }
        }
        return tokens;
    }

    // Re-encodes a token list back into a LibSerialize byte stream.
    function encodeLibSerialize(tokens) {
        const out = [];
        for (const t of tokens) {
            if (typeof t === 'number') {
                out.push(t);
            } else if (typeof t === 'string') {
                const bytes = new TextEncoder().encode(t);
                const len = bytes.length;
                if (len < 16) {
                    out.push(0x40 + len);
                } else if (len <= 0xFF) {
                    out.push(0x58, len);
                } else if (len <= 0xFFFF) {
                    out.push(0x59, (len >> 8) & 0xFF, len & 0xFF);
                } else if (len <= 0xFFFFFF) {
                    out.push(0x5A, (len >> 16) & 0xFF, (len >> 8) & 0xFF, len & 0xFF);
                }
                for (const b of bytes) out.push(b);
            }
        }
        return new Uint8Array(out);
    }

    // Scans forward for a key token and returns the index of its following value.
    function scanAheadIdx(tokens, startIndex, targetKey, maxLookahead = 15) {
        for (let j = 1; j <= maxLookahead && startIndex + j < tokens.length; j++) {
            if (tokens[startIndex + j] === targetKey) {
                return tokens[startIndex + j + 1] !== undefined ? startIndex + j + 1 : -1;
            }
        }
        return -1;
    }

    // ---------------------------------------------------------------------
    // TOKEN-LEVEL CBOR READER
    // The profile payload is CBOR. extractLibSerializeTokens keeps strings
    // as strings and every other byte as a numeric token. These helpers walk
    // that stream while keeping the token index of each value so edit mode
    // can still write changes back.
    // ---------------------------------------------------------------------

    function readCborCount(tokens, index, base) {
        const byte = tokens[index];
        if (typeof byte !== 'number') return null;
        const extra = byte - base;
        if (extra < 0) return null;
        if (extra <= 0x17) return { count: extra, next: index + 1 };
        if (extra === 0x18) return { count: Number(tokens[index + 1]) || 0, next: index + 2 };
        if (extra === 0x19) {
            return { count: ((Number(tokens[index + 1]) || 0) << 8) | (Number(tokens[index + 2]) || 0), next: index + 3 };
        }
        if (extra === 0x1a || extra === 0x1b) {
            const width = extra === 0x1a ? 4 : 8;
            let count = 0;
            for (let k = 1; k <= width; k++) count = count * 256 + (Number(tokens[index + k]) || 0);
            return { count, next: index + width + 1 };
        }
        return null;
    }

    function decodeCborFloatBytes(bytes) {
        if (bytes.length !== 8 || bytes.some(b => typeof b !== 'number')) return NaN;
        const view = new DataView(new ArrayBuffer(8));
        for (let i = 0; i < 8; i++) view.setUint8(i, bytes[i] & 0xff);
        return view.getFloat64(0, false);
    }

    // Reads one CBOR value from the token stream. Returns its decoded value,
    // the index of the next token, and edit-mode token indices for children.
    function readCborValue(tokens, index) {
        if (index >= tokens.length) return { value: undefined, next: index, valueIdx: -1 };
        const token = tokens[index];
        if (typeof token === 'string') {
            return { value: token, next: index + 1, valueIdx: index };
        }
        const byte = token;

        if (byte <= 0x17) return { value: byte, next: index + 1, valueIdx: index };
        if (byte === 0x18) return { value: tokens[index + 1], next: index + 2, valueIdx: index + 1 };
        if (byte === 0x19) {
            return { value: ((tokens[index + 1] & 0xff) << 8) | (tokens[index + 2] & 0xff), next: index + 3, valueIdx: index };
        }
        if (byte === 0x1a || byte === 0x1b) {
            const width = byte === 0x1a ? 4 : 8;
            let value = 0;
            for (let k = 1; k <= width; k++) value = value * 256 + ((Number(tokens[index + k]) || 0) & 0xff);
            return { value, next: index + width + 1, valueIdx: index };
        }
        if (byte >= 0x20 && byte <= 0x37) {
            return { value: -1 - (byte - 0x20), next: index + 1, valueIdx: index };
        }
        if (byte === 0x38) return { value: -1 - (Number(tokens[index + 1]) || 0), next: index + 2, valueIdx: index + 1 };
        if (byte === 0x39) {
            const raw = ((tokens[index + 1] & 0xff) << 8) | (tokens[index + 2] & 0xff);
            return { value: -1 - raw, next: index + 3, valueIdx: index };
        }
        if (byte === 0x3a || byte === 0x3b) {
            const width = byte === 0x3a ? 4 : 8;
            let raw = 0;
            for (let k = 1; k <= width; k++) raw = raw * 256 + ((Number(tokens[index + k]) || 0) & 0xff);
            return { value: -1 - raw, next: index + width + 1, valueIdx: index };
        }

        // Arrays.
        if (byte >= 0x80 && byte <= 0x9b) {
            const header = readCborCount(tokens, index, 0x80);
            if (!header) return { value: undefined, next: index + 1, valueIdx: -1 };
            let cur = header.next;
            const items = [];
            const value = [];
            for (let n = 0; n < header.count && cur < tokens.length; n++) {
                const item = readCborValue(tokens, cur);
                if (item.next <= cur) break;
                items.push(item);
                value.push(item.value);
                cur = item.next;
            }
            return { value, items, next: cur, valueIdx: index };
        }

        // Maps / tables.
        if (byte >= 0xa0 && byte <= 0xbb) {
            const header = readCborCount(tokens, index, 0xa0);
            if (!header) return { value: undefined, next: index + 1, valueIdx: -1 };
            let cur = header.next;
            const entries = [];
            const value = {};
            const indices = {};
            for (let n = 0; n < header.count && cur < tokens.length; n++) {
                const keyResult = readCborValue(tokens, cur);
                if (keyResult.next <= cur) break;
                const valResult = readCborValue(tokens, keyResult.next);
                if (valResult.next <= keyResult.next) break;
                entries.push({ key: keyResult.value, value: valResult.value, keyIdx: keyResult.valueIdx, valIdx: valResult.valueIdx });
                if (keyResult.value !== undefined) {
                    value[keyResult.value] = valResult.value;
                    indices[keyResult.value] = valResult.valueIdx;
                }
                cur = valResult.next;
            }
            return { value, entries, indices, next: cur, valueIdx: index };
        }

        // Floats.
        if (byte === 0xfb) {
            const bytes = tokens.slice(index + 1, index + 9);
            return { value: decodeCborFloatBytes(bytes), next: Math.min(index + 9, tokens.length), valueIdx: index };
        }
        if (byte === 0xfa) {
            const bytes = tokens.slice(index + 1, index + 5);
            let value = NaN;
            if (bytes.length === 4 && bytes.every(b => typeof b === 'number')) {
                const view = new DataView(new ArrayBuffer(4));
                for (let i = 0; i < 4; i++) view.setUint8(i, bytes[i] & 0xff);
                value = view.getFloat32(0, false);
            }
            return { value, next: Math.min(index + 5, tokens.length), valueIdx: index };
        }
        if (byte === 0xf9) return { value: NaN, next: Math.min(index + 3, tokens.length), valueIdx: index };

        // Simple values.
        if (byte === 0xf4) return { value: false, next: index + 1, valueIdx: index };
        if (byte === 0xf5) return { value: true, next: index + 1, valueIdx: index };
        if (byte === 0xf6 || byte === 0xf7) return { value: null, next: index + 1, valueIdx: index };

        return { value: byte, next: index + 1, valueIdx: index };
    }

    // Converts TRP3's normalized RGB table ({r,g,b} on a 0-1 scale) to a CSS hex colour.
    function colorTableToHex(color) {
        if (!color || typeof color !== 'object' || Array.isArray(color)) return "";
        const channels = [Number(color.r), Number(color.g), Number(color.b)];
        if (!channels.every(Number.isFinite)) return "";
        const hex = value => Math.max(0, Math.min(255, Math.round(value * 255))).toString(16).padStart(2, '0');
        return `#${hex(channels[0])}${hex(channels[1])}${hex(channels[2])}`;
    }

    // Reads characteristics.PS (the personality traits array) from the token stream.
    function parseCborPersonality(tokens) {
        for (let i = 0; i < tokens.length; i++) {
            if (tokens[i] !== "PS") continue;
            const arrayResult = readCborValue(tokens, i + 1);
            if (!Array.isArray(arrayResult.value) || !arrayResult.items || arrayResult.items.length === 0) continue;

            const parsed = [];
            for (const item of arrayResult.items) {
                const data = item.value;
                if (!data || typeof data !== 'object' || Array.isArray(data)) continue;
                const indices = item.indices || {};
                const hasPresetId = data.ID !== undefined;
                const isCustom = data.LT !== undefined || data.RT !== undefined
                    || data.LI !== undefined || data.RI !== undefined;
                if (!hasPresetId && !isCustom) continue;

                let value = 10;
                let maxValue = 20;
                let valIdx = -1;
                if (data.V2 !== undefined) {
                    value = data.V2;
                    maxValue = 20;
                    valIdx = indices.V2 !== undefined ? indices.V2 : -1;
                } else if (data.VA !== undefined) {
                    value = data.VA;
                    maxValue = 6;
                    valIdx = indices.VA !== undefined ? indices.VA : -1;
                }

                if (hasPresetId) {
                    const preset = TRP3.defaults[String(data.ID)] || {
                        leftName: "Unknown", rightName: "Unknown", leftIcon: "", rightIcon: ""
                    };
                    parsed.push({
                        ...preset,
                        leftNameIdx: -1, rightNameIdx: -1, lIcIdx: -1, rIcIdx: -1,
                        leftColor: "", rightColor: "",
                        value, maxValue, valIdx, presetId: data.ID
                    });
                } else {
                    parsed.push({
                        leftName: typeof data.LT === 'string' ? data.LT : "Unknown",
                        rightName: typeof data.RT === 'string' ? data.RT : "Unknown",
                        leftIcon: typeof data.LI === 'string' ? data.LI : "",
                        rightIcon: typeof data.RI === 'string' ? data.RI : "",
                        leftNameIdx: indices.LT !== undefined ? indices.LT : -1,
                        rightNameIdx: indices.RT !== undefined ? indices.RT : -1,
                        lIcIdx: indices.LI !== undefined ? indices.LI : -1,
                        rIcIdx: indices.RI !== undefined ? indices.RI : -1,
                        leftColor: colorTableToHex(data.LC),
                        rightColor: colorTableToHex(data.RC),
                        value, maxValue, valIdx
                    });
                }
            }
            if (parsed.length > 0) return parsed;
        }
        return [];
    }

    // ---------------------------------------------------------------------
    // PROFILE PARSER
    // ---------------------------------------------------------------------

    // Walks the token stream and builds the structured profile object.
    // `_meta` records token indices so edit mode can write values back.
    function parseTRP3Data(tokens) {
        const p = {
            firstName: "", lastName: "", fullTitle: "", race: "", role: "", class: "", icon: "",
            currently: "", ooc: "",
            attributes: [], traits: [], personality: [], aboutRaw: "", aboutStripped: "", tokens: tokens, _meta: {}
        };

        let longestStr = "";
        let longestIdx = -1;
        const legacyPersonality = [];

        for (let i = 0; i < tokens.length; i++) {
            const s = tokens[i];
            if (typeof s !== 'string') continue;

            if (s.length > longestStr.length) {
                longestStr = s;
                longestIdx = i;
            }

            if (s === "IC" && typeof tokens[i + 1] === "string" && !p.icon && p.attributes.length === 0 && p.traits.length === 0) { p.icon = tokens[i + 1]; p._meta.iconIdx = i + 1; }
            if (s === "FN") { p.firstName = tokens[i + 1]; p._meta.firstIdx = i + 1; }
            if (s === "LN") { p.lastName = tokens[i + 1]; p._meta.lastIdx = i + 1; }
            if (s === "PT" || s === "FT") { p.fullTitle = tokens[i + 1]; p._meta.titleIdx = i + 1; }
            if (s === "RA") { p.race = tokens[i + 1]; p._meta.raceIdx = i + 1; }
            if (s === "CL") { p.class = tokens[i + 1]; p._meta.classIdx = i + 1; }
            if (s === "RO") { p.role = tokens[i + 1]; p._meta.roleIdx = i + 1; }
            if (s === "profileName" && !p.firstName) { p.firstName = tokens[i + 1]; p._meta.firstIdx = i + 1; }
            // player.character.CU = "Currently" (IC status) and CO = "Other information (OOC)".
            if (s === "CU" && p._meta.currentlyIdx === undefined && typeof tokens[i + 1] === "string") {
                p.currently = tokens[i + 1];
                p._meta.currentlyIdx = i + 1;
            }
            if (s === "CO" && p._meta.oocIdx === undefined && typeof tokens[i + 1] === "string") {
                p.ooc = tokens[i + 1];
                p._meta.oocIdx = i + 1;
            }

            if (s === "NA") {
                const nIdx = i + 1;
                const vIdx = scanAheadIdx(tokens, i, "VA", 8);
                const icIdx = scanAheadIdx(tokens, i, "IC", 8);
                p.attributes.push({ name: tokens[nIdx], nameIdx: nIdx, value: tokens[vIdx], valIdx: vIdx, icon: tokens[icIdx], icIdx: icIdx });
            }
            if (s === "TI") {
                const tIdx = i + 1;
                const textIdx = scanAheadIdx(tokens, i, "TX", 8);
                const icIdx = scanAheadIdx(tokens, i, "IC", 8);
                p.traits.push({ title: tokens[tIdx], titleIdx: tIdx, text: tokens[textIdx], textIdx: textIdx, icon: tokens[icIdx], icIdx: icIdx });
            }
            // Legacy custom-trait layout retained as a fallback for old payloads.
            if (s === "lN") {
                const lnIdx = i + 1;
                const rnIdx = scanAheadIdx(tokens, i, "rN", 15);
                const lIcIdx = scanAheadIdx(tokens, i, "lI", 15);
                const rIcIdx = scanAheadIdx(tokens, i, "rI", 15);
                const vIdx = scanAheadIdx(tokens, i, "v", 15);
                legacyPersonality.push({
                    leftName: tokens[lnIdx], leftNameIdx: lnIdx, rightName: tokens[rnIdx], rightNameIdx: rnIdx,
                    leftIcon: tokens[lIcIdx], lIcIdx: lIcIdx, rightIcon: tokens[rIcIdx], rIcIdx: rIcIdx,
                    leftColor: "", rightColor: "",
                    value: tokens[vIdx], maxValue: 4, valIdx: vIdx
                });
            }
            // Very old payloads stored presets as flat numeric fields keyed by preset ID.
            if (TRP3.defaults[s]) {
                const vIdx = i + 1;
                const val = tokens[vIdx];
                if (typeof val === "number" && val >= 0 && val <= 4) {
                    legacyPersonality.push({
                        ...TRP3.defaults[s],
                        leftNameIdx: -1, rightNameIdx: -1, lIcIdx: -1, rIcIdx: -1,
                        leftColor: "", rightColor: "",
                        value: val, maxValue: 4, valIdx: vIdx, presetId: Number(s)
                    });
                }
            }
        }

        const cborPersonality = parseCborPersonality(tokens);
        p.personality = cborPersonality.length > 0 ? cborPersonality : legacyPersonality;

        // The longest string in the payload is the about text.
        p.aboutRaw = longestStr;
        p._meta.aboutIdx = longestIdx;

        let cleanedAbout = p.aboutRaw;
        const btxyIdx = cleanedAbout.indexOf('BTXY');
        if (btxyIdx !== -1) {
            cleanedAbout = cleanedAbout.substring(btxyIdx + 4).replace(/^[^a-zA-Z0-9{[(<"]+/, '');
        }
        p.aboutStripped = cleanedAbout.trim();

        // De-duplicate repeated entries gathered by look-ahead scanning.
        p.attributes = p.attributes.filter((v, i, a) => a.findIndex(t => (t.name === v.name)) === i);
        p.traits = p.traits.filter((v, i, a) => a.findIndex(t => (t.title === v.title)) === i);

        return p;
    }

    // ---------------------------------------------------------------------
    // PERSONALITY VALUE HELPERS
    // ---------------------------------------------------------------------

    // Normalizes a stored personality value to a percentage.
    // Current TRP3 payloads use V2 on a 0-20 scale; older VA values use 0-6.
    // The fallback keeps compatibility with the legacy 0-4 / 0-100 inputs.
    function personalityPercent(value, maxValue) {
        const val = parseFloat(value);
        if (isNaN(val)) return 50;
        const max = parseFloat(maxValue);
        if (Number.isFinite(max) && max > 0) {
            return Math.max(0, Math.min(100, (val / max) * 100));
        }
        if (val >= 0 && val <= 4) return (val / 4) * 100;
        if (val > 4 && val <= 100) return val;
        return 50;
    }

    TRP3.extractLibSerializeTokens = extractLibSerializeTokens;
    TRP3.encodeLibSerialize = encodeLibSerialize;
    TRP3.scanAheadIdx = scanAheadIdx;
    TRP3.parseTRP3Data = parseTRP3Data;
    TRP3.personalityPercent = personalityPercent;
})();

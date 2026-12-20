/**
 * Client-side Anki .apkg loader, SQLite/Protobuf parser, Mustache template renderer,
 * and lazy media (audio & image) resolver.
 * Supports Anki 2.0 (.anki2), Anki 2.1 (.anki21), and Anki 23.10+ (.anki21b zstd).
 */
(function (global) {
    'use strict';

    const CDN_LIBS = {
        jszip: [
            'https://cdn.jsdelivr.net/npm/jszip@3.10.1/dist/jszip.min.js',
            'https://cdnjs.cloudflare.com/ajax/libs/jszip/3.10.1/jszip.min.js',
            'https://unpkg.com/jszip@3.10.1/dist/jszip.min.js'
        ],
        sqljs: [
            {
                script: 'https://cdn.jsdelivr.net/npm/sql.js@1.11.0/dist/sql-wasm.js',
                wasmBase: 'https://cdn.jsdelivr.net/npm/sql.js@1.11.0/dist/'
            },
            {
                script: 'https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.11.0/sql-wasm.js',
                wasmBase: 'https://cdnjs.cloudflare.com/ajax/libs/sql.js/1.11.0/'
            },
            {
                script: 'https://unpkg.com/sql.js@1.11.0/dist/sql-wasm.js',
                wasmBase: 'https://unpkg.com/sql.js@1.11.0/dist/'
            }
        ],
        fzstd: [
            'https://cdn.jsdelivr.net/npm/fzstd@0.1.1/umd/index.js',
            'https://unpkg.com/fzstd@0.1.1/umd/index.js'
        ]
    };

    let sqlJsPromise = null;
    let jsZipPromise = null;
    let fzstdPromise = null;

    function loadScriptOnce(url) {
        return new Promise((resolve, reject) => {
            const s = document.createElement('script');
            s.src = url;
            s.async = true;
            s.onload = () => resolve();
            s.onerror = () => {
                s.remove();
                reject(new Error(`No se pudo cargar librería: ${url}`));
            };
            document.head.appendChild(s);
        });
    }

    async function ensureJSZip() {
        if (global.JSZip) return global.JSZip;
        if (!jsZipPromise) {
            jsZipPromise = (async () => {
                let lastErr;
                for (const url of CDN_LIBS.jszip) {
                    try {
                        await loadScriptOnce(url);
                        if (global.JSZip) return global.JSZip;
                    } catch (e) {
                        lastErr = e;
                    }
                }
                jsZipPromise = null;
                throw lastErr || new Error('No se pudo cargar JSZip');
            })();
        }
        return jsZipPromise;
    }

    async function ensureSqlJs() {
        if (sqlJsPromise) return sqlJsPromise;
        sqlJsPromise = (async () => {
            let lastErr;
            for (const cfg of CDN_LIBS.sqljs) {
                try {
                    if (!global.initSqlJs) {
                        await loadScriptOnce(cfg.script);
                    }
                    if (global.initSqlJs) {
                        return await global.initSqlJs({
                            locateFile: (file) => `${cfg.wasmBase}${file}`
                        });
                    }
                } catch (e) {
                    lastErr = e;
                }
            }
            sqlJsPromise = null;
            throw lastErr || new Error('No se pudo cargar sql.js');
        })();
        return sqlJsPromise;
    }

    async function ensureFzstd() {
        if (global.fzstd) return global.fzstd;
        if (!fzstdPromise) {
            fzstdPromise = (async () => {
                let lastErr;
                for (const url of CDN_LIBS.fzstd) {
                    try {
                        await loadScriptOnce(url);
                        if (global.fzstd) return global.fzstd;
                    } catch (e) {
                        lastErr = e;
                    }
                }
                fzstdPromise = null;
                throw lastErr || new Error('No se pudo cargar fzstd (necesario para .anki21b)');
            })();
        }
        return fzstdPromise;
    }

    function isZstd(bytes) {
        return bytes && bytes.length >= 4 &&
            bytes[0] === 0x28 && bytes[1] === 0xB5 && bytes[2] === 0x2F && bytes[3] === 0xFD;
    }

    async function maybeDecompressZstd(bytes) {
        if (!isZstd(bytes)) return bytes;
        const fzstd = await ensureFzstd();
        return fzstd.decompress(bytes);
    }

    // --- Minimal Protobuf Reader (for Anki 23.10+ .anki21b media & templates) ---

    function readVarint(buf, offset) {
        let result = 0;
        let shift = 0;
        let pos = offset;
        while (pos < buf.length) {
            const byte = buf[pos++];
            result += (byte & 0x7f) * Math.pow(2, shift);
            if ((byte & 0x80) === 0) break;
            shift += 7;
        }
        return { value: result, offset: pos };
    }

    function parseProtobufFields(buf) {
        const fields = [];
        let pos = 0;
        while (pos < buf.length) {
            const tag = readVarint(buf, pos);
            pos = tag.offset;
            const fieldNum = Math.floor(tag.value / 8);
            const wireType = tag.value & 7;
            if (wireType === 0) {
                const v = readVarint(buf, pos);
                pos = v.offset;
                fields.push({ fieldNum, wireType, value: v.value });
            } else if (wireType === 1) {
                fields.push({ fieldNum, wireType, value: buf.subarray(pos, pos + 8) });
                pos += 8;
            } else if (wireType === 2) {
                const len = readVarint(buf, pos);
                pos = len.offset;
                const slice = buf.subarray(pos, pos + len.value);
                pos += len.value;
                fields.push({ fieldNum, wireType, value: slice });
            } else if (wireType === 5) {
                fields.push({ fieldNum, wireType, value: buf.subarray(pos, pos + 4) });
                pos += 4;
            } else {
                break;
            }
        }
        return fields;
    }

    const utf8Decoder = new TextDecoder('utf-8');

    function parseProtobufMedia(bytes) {
        // MediaEntries { repeated MediaEntry entries = 1; }
        // MediaEntry { string name = 1; uint32 size = 2; bytes sha1 = 3; }
        const map = {};
        const outer = parseProtobufFields(bytes);
        let idx = 0;
        for (const f of outer) {
            if (f.fieldNum === 1 && f.wireType === 2) {
                const inner = parseProtobufFields(f.value);
                const nameField = inner.find(x => x.fieldNum === 1 && x.wireType === 2);
                if (nameField) {
                    map[String(idx)] = utf8Decoder.decode(nameField.value);
                }
                idx++;
            }
        }
        return map;
    }

    function parseTemplateConfigProtobuf(bytes) {
        // TemplateConfig { string q_format = 1; string a_format = 2; ... }
        const fields = parseProtobufFields(bytes);
        let qfmt = '';
        let afmt = '';
        for (const f of fields) {
            if (f.fieldNum === 1 && f.wireType === 2) qfmt = utf8Decoder.decode(f.value);
            if (f.fieldNum === 2 && f.wireType === 2) afmt = utf8Decoder.decode(f.value);
        }
        return { qfmt, afmt };
    }

    function parseNotetypeConfigProtobuf(bytes) {
        // NotetypeConfig { Kind kind = 1; uint32 sort_field_idx = 2; string css = 3; ... }
        const fields = parseProtobufFields(bytes);
        let css = '';
        for (const f of fields) {
            if (f.fieldNum === 3 && f.wireType === 2) css = utf8Decoder.decode(f.value);
        }
        return { css };
    }

    // --- Anki Mustache Template Engine ---

    function stripHtml(html) {
        return String(html || '').replace(/<[^>]*>/g, '').trim();
    }

    function stripSoundTags(html) {
        return String(html || '').replace(/\[sound:[^\]]+\]/gi, '');
    }

    function extractSoundTags(html) {
        const sounds = [];
        const regex = /\[sound:([^\]]+)\]/gi;
        let m;
        while ((m = regex.exec(String(html || ''))) !== null) {
            const fname = m[1].trim();
            if (fname && !sounds.includes(fname)) sounds.push(fname);
        }
        return sounds;
    }

    function applyFurigana(text, mode) {
        // Matches e.g. 漢字[かんじ] or word[reading]
        return String(text || '').replace(/([^\s<>\[\]]+)\[([^\[\]]+)\]/g, (_, base, reading) => {
            if (mode === 'kana') return reading;
            if (mode === 'kanji') return base;
            return `<ruby>${base}<rt>${reading}</rt></ruby>`;
        });
    }

    function applyCloze(text, ordIndex, isBack) {
        const targetNum = ordIndex + 1;
        return String(text || '').replace(/\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/gi, (_, numStr, answer, hint) => {
            const num = parseInt(numStr, 10);
            if (num !== targetNum) return answer;
            if (isBack) {
                return `<span class="cloze">${answer}</span>`;
            }
            return `<span class="cloze">[${hint ? hint : '...'}]</span>`;
        });
    }

    function renderAnkiTemplate(template, fieldMap, opts) {
        const isBack = !!(opts && opts.isBack);
        const ord = (opts && typeof opts.ord === 'number') ? opts.ord : 0;
        const frontSide = (opts && opts.frontSide) ? opts.frontSide : '';
        let out = String(template || '');

        // Resolve {{FrontSide}} first (strip sound tags like desktop Anki does so audio isn't duplicated)
        if (isBack) {
            out = out.replace(/\{\{\s*FrontSide\s*\}\}/g, () => stripSoundTags(frontSide));
        }

        // Case-insensitive lookup helper
        const lowerMap = {};
        for (const k of Object.keys(fieldMap)) {
            lowerMap[k.toLowerCase()] = fieldMap[k];
        }
        const getField = (rawName) => {
            const name = rawName.trim();
            if (Object.prototype.hasOwnProperty.call(fieldMap, name)) return fieldMap[name] || '';
            const lower = name.toLowerCase();
            if (Object.prototype.hasOwnProperty.call(lowerMap, lower)) return lowerMap[lower] || '';
            return '';
        };

        // Resolve conditional blocks {{#Field}}...{{/Field}} and {{^Field}}...{{/Field}}
        // Loop up to 10 passes to handle nested conditionals
        for (let pass = 0; pass < 10; pass++) {
            const before = out;
            out = out.replace(/\{\{([#^])([^{}]+?)\}\}([\s\S]*?)\{\{\/\2\}\}/g, (_, op, fieldName, inner) => {
                const val = getField(fieldName);
                const nonEmpty = stripHtml(val).length > 0 || /<img\b|\[sound:/i.test(val);
                if (op === '#') return nonEmpty ? inner : '';
                return nonEmpty ? '' : inner;
            });
            if (out === before) break;
        }

        // Resolve field substitutions and filters: {{filter:Field}} or {{Field}}
        out = out.replace(/\{\{([^{}]+?)\}\}/g, (match, expr) => {
            const trimmed = expr.trim();
            if (!trimmed || trimmed.startsWith('!') || trimmed.startsWith('#') || trimmed.startsWith('^') || trimmed.startsWith('/')) {
                return '';
            }
            const parts = trimmed.split(':');
            const fieldName = parts[parts.length - 1].trim();
            const filters = parts.slice(0, -1).map(s => s.trim().toLowerCase());
            let val = getField(fieldName);

            for (let i = filters.length - 1; i >= 0; i--) {
                const flt = filters[i];
                if (flt === 'text') {
                    val = stripHtml(val);
                } else if (flt === 'furigana') {
                    val = applyFurigana(val, 'furigana');
                } else if (flt === 'kana') {
                    val = applyFurigana(val, 'kana');
                } else if (flt === 'kanji') {
                    val = applyFurigana(val, 'kanji');
                } else if (flt === 'cloze') {
                    val = applyCloze(val, ord, isBack);
                } else if (flt === 'type') {
                    val = isBack ? `<div class="anki-type-answer">${stripHtml(val)}</div>` : '';
                } else if (flt === 'hint') {
                    if (stripHtml(val).length > 0) {
                        val = `<details class="anki-hint"><summary>Mostrar ${fieldName}</summary><div>${val}</div></details>`;
                    } else {
                        val = '';
                    }
                }
            }
            return val;
        });

        // Strip <script> tags for security and to avoid colliding with app hotkeys
        out = out.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');

        return out;
    }

    function guessMimeType(filename) {
        const ext = (String(filename).split('.').pop() || '').toLowerCase();
        const table = {
            mp3: 'audio/mpeg',
            ogg: 'audio/ogg',
            oga: 'audio/ogg',
            wav: 'audio/wav',
            m4a: 'audio/mp4',
            aac: 'audio/aac',
            flac: 'audio/flac',
            webm: 'audio/webm',
            png: 'image/png',
            jpg: 'image/jpeg',
            jpeg: 'image/jpeg',
            gif: 'image/gif',
            webp: 'image/webp',
            svg: 'image/svg+xml',
            avif: 'image/avif'
        };
        return table[ext] || 'application/octet-stream';
    }

    function escapeAttr(str) {
        return String(str)
            .replace(/&/g, '&amp;')
            .replace(/"/g, '&quot;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;');
    }

    // --- Main APKG Parser ---

    async function parseApkg(sourceData, options) {
        const onProgress = (options && options.onProgress) || (() => {});
        const deckLabel = (options && options.name) || 'Mazo Anki';

        onProgress('Cargando librerías de Anki (.apkg)...', null);
        const [JSZip, SQL] = await Promise.all([ensureJSZip(), ensureSqlJs()]);

        onProgress('Abriendo paquete .apkg...', null);
        const zip = await JSZip.loadAsync(sourceData);

        // 1. Choose SQLite database entry
        let dbEntryName = null;
        for (const cand of ['collection.anki21b', 'collection.anki21', 'collection.anki2']) {
            if (zip.file(cand)) {
                dbEntryName = cand;
                break;
            }
        }
        if (!dbEntryName) {
            throw new Error('No se encontró una base de datos de Anki válida dentro del archivo .apkg');
        }

        onProgress(`Descomprimiendo base de datos (${dbEntryName})...`, null);
        let dbBytes = await zip.file(dbEntryName).async('uint8array');
        dbBytes = await maybeDecompressZstd(dbBytes);

        // 2. Parse media map (filename -> zipEntryKey)
        const mediaByFilename = new Map();
        const mediaEntry = zip.file('media');
        if (mediaEntry) {
            try {
                let mediaBytes = await mediaEntry.async('uint8array');
                mediaBytes = await maybeDecompressZstd(mediaBytes);
                // Detect JSON vs Protobuf
                let firstNonWs = 0;
                while (firstNonWs < mediaBytes.length && (mediaBytes[firstNonWs] === 0x20 || mediaBytes[firstNonWs] === 0x0A || mediaBytes[firstNonWs] === 0x0D || mediaBytes[firstNonWs] === 0x09)) {
                    firstNonWs++;
                }
                let rawMediaMap = {};
                if (firstNonWs < mediaBytes.length && mediaBytes[firstNonWs] === 0x7B) { // '{'
                    rawMediaMap = JSON.parse(utf8Decoder.decode(mediaBytes));
                } else {
                    rawMediaMap = parseProtobufMedia(mediaBytes);
                }
                for (const [zipKey, filename] of Object.entries(rawMediaMap)) {
                    if (filename) {
                        mediaByFilename.set(filename, zipKey);
                        try {
                            const decoded = decodeURIComponent(filename);
                            if (decoded !== filename) mediaByFilename.set(decoded, zipKey);
                        } catch (_) {}
                    }
                }
            } catch (e) {
                console.warn('No se pudo leer el índice multimedia del .apkg:', e);
            }
        }

        // 3. Query SQLite database
        onProgress('Leyendo tarjetas y plantillas...', null);
        const db = new SQL.Database(dbBytes);

        try {
            const tablesRes = db.exec("SELECT name FROM sqlite_master WHERE type='table'");
            const tableSet = new Set(tablesRes.length ? tablesRes[0].values.map(r => r[0]) : []);

            // Models (Note Types)
            const models = {}; // mid (string) -> { name, css, fields: [], tmpls: [] }

            if (tableSet.has('notetypes') && tableSet.has('fields') && tableSet.has('templates')) {
                const ntRes = db.exec('SELECT id, name, config FROM notetypes');
                if (ntRes.length) {
                    for (const [id, name, config] of ntRes[0].values) {
                        const parsed = (config instanceof Uint8Array && config.length)
                            ? parseNotetypeConfigProtobuf(config)
                            : { css: '' };
                        models[String(id)] = {
                            name: name || 'Nota',
                            css: parsed.css || '',
                            fields: [],
                            tmpls: []
                        };
                    }
                }
                const fRes = db.exec('SELECT ntid, ord, name FROM fields');
                if (fRes.length) {
                    const grouped = {};
                    for (const [ntid, ord, name] of fRes[0].values) {
                        const k = String(ntid);
                        if (!grouped[k]) grouped[k] = [];
                        grouped[k].push({ ord: Number(ord), name });
                    }
                    for (const [k, arr] of Object.entries(grouped)) {
                        arr.sort((a, b) => a.ord - b.ord);
                        if (models[k]) models[k].fields = arr.map(x => x.name);
                    }
                }
                const tRes = db.exec('SELECT ntid, ord, name, config FROM templates');
                if (tRes.length) {
                    const grouped = {};
                    for (const [ntid, ord, name, config] of tRes[0].values) {
                        const k = String(ntid);
                        if (!grouped[k]) grouped[k] = [];
                        const parsed = (config instanceof Uint8Array && config.length)
                            ? parseTemplateConfigProtobuf(config)
                            : { qfmt: '', afmt: '' };
                        grouped[k].push({ ord: Number(ord), name: name || `Card ${ord + 1}`, qfmt: parsed.qfmt, afmt: parsed.afmt });
                    }
                    for (const [k, arr] of Object.entries(grouped)) {
                        arr.sort((a, b) => a.ord - b.ord);
                        if (models[k]) models[k].tmpls = arr;
                    }
                }
            }

            // Classic col.models JSON (used in .anki2 and .anki21)
            if (Object.keys(models).length === 0 && tableSet.has('col')) {
                const colRes = db.exec('SELECT models FROM col');
                if (colRes.length && colRes[0].values.length && colRes[0].values[0][0]) {
                    const rawModels = JSON.parse(colRes[0].values[0][0]);
                    for (const [mid, m] of Object.entries(rawModels)) {
                        models[String(mid)] = {
                            name: m.name || 'Nota',
                            css: m.css || '',
                            fields: (m.flds || []).slice().sort((a, b) => (a.ord || 0) - (b.ord || 0)).map(f => f.name),
                            tmpls: (m.tmpls || []).slice().sort((a, b) => (a.ord || 0) - (b.ord || 0)).map(t => ({
                                ord: t.ord || 0,
                                name: t.name || 'Card',
                                qfmt: t.qfmt || '',
                                afmt: t.afmt || ''
                            }))
                        };
                    }
                }
            }

            // Decks map: did (string) -> displayName
            const deckNames = {};
            if (tableSet.has('decks')) {
                const dRes = db.exec('SELECT id, name FROM decks');
                if (dRes.length) {
                    for (const [id, name] of dRes[0].values) {
                        deckNames[String(id)] = String(name || 'Default').replace(/\x1f/g, '::');
                    }
                }
            }
            if (Object.keys(deckNames).length === 0 && tableSet.has('col')) {
                const colRes = db.exec('SELECT decks FROM col');
                if (colRes.length && colRes[0].values.length && colRes[0].values[0][0]) {
                    const rawDecks = JSON.parse(colRes[0].values[0][0]);
                    for (const [did, d] of Object.entries(rawDecks)) {
                        deckNames[String(did)] = String((d && d.name) || 'Default').replace(/\x1f/g, '::');
                    }
                }
            }

            // Notes map: nid (string) -> { mid, flds: [], tags }
            const notesMap = new Map();
            const notesRes = db.exec('SELECT id, mid, flds, tags FROM notes');
            if (notesRes.length) {
                for (const [id, mid, flds, tags] of notesRes[0].values) {
                    notesMap.set(String(id), {
                        mid: String(mid),
                        flds: String(flds || '').split('\x1f'),
                        tags: String(tags || '').trim()
                    });
                }
            }

            // Cards
            const cardsRes = db.exec('SELECT id, nid, did, ord FROM cards');
            const parsedCards = [];
            const subdeckCounts = new Map();

            let cardCounter = 0;
            if (cardsRes.length) {
                for (const [cid, nid, did, ordRaw] of cardsRes[0].values) {
                    const note = notesMap.get(String(nid));
                    if (!note) continue;
                    const model = models[note.mid];
                    const ord = Number(ordRaw) || 0;
                    const deckName = deckNames[String(did)] || deckLabel;
                    const subdeckParts = deckName.split('::');
                    const subdeckLeaf = subdeckParts[subdeckParts.length - 1];

                    const fieldMap = {
                        Tags: note.tags,
                        Type: model ? model.name : 'Note',
                        Deck: deckName,
                        Subdeck: subdeckLeaf
                    };
                    if (model && model.fields.length) {
                        model.fields.forEach((fname, idx) => {
                            fieldMap[fname] = note.flds[idx] !== undefined ? note.flds[idx] : '';
                        });
                    }

                    let tmpl = null;
                    if (model && model.tmpls.length) {
                        tmpl = model.tmpls[ord] || model.tmpls[0];
                    }
                    fieldMap.Card = tmpl ? tmpl.name : `Card ${ord + 1}`;

                    let frontHtml = '';
                    let backHtml = '';
                    if (tmpl && (tmpl.qfmt || tmpl.afmt)) {
                        frontHtml = renderAnkiTemplate(tmpl.qfmt, fieldMap, { isBack: false, ord });
                        backHtml = renderAnkiTemplate(tmpl.afmt, fieldMap, { isBack: true, ord, frontSide: frontHtml });
                    } else {
                        // Graceful fallback if template missing
                        frontHtml = note.flds[0] || '';
                        backHtml = note.flds.slice(1).filter(Boolean).join('<hr>');
                    }

                    const frontAudios = extractSoundTags(frontHtml);
                    const backAudios = extractSoundTags(backHtml);

                    // Replace [sound:...] with inline clickable play buttons
                    const replaceSoundsWithButtons = (html) => {
                        return html.replace(/\[sound:([^\]]+)\]/gi, (_, rawName) => {
                            const fname = rawName.trim();
                            return `<button type="button" class="anki-audio-btn" data-sound="${escapeAttr(fname)}" title="Escuchar audio">🔊</button>`;
                        });
                    };

                    // Rewrite local <img src="..."> to data-anki-src so browser doesn't 404 before lazy blob extraction
                    const rewriteLocalImages = (html) => {
                        return html.replace(/<img\b([^>]*?)\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))([^>]*)>/gi, (match, before, dSrc, sSrc, uSrc, after) => {
                            const src = (dSrc !== undefined ? dSrc : (sSrc !== undefined ? sSrc : uSrc)) || '';
                            if (/^(https?:|data:|blob:|\/\/)/i.test(src.trim())) {
                                return match;
                            }
                            return `<img${before}data-anki-src="${escapeAttr(src.trim())}"${after}>`;
                        });
                    };

                    frontHtml = rewriteLocalImages(replaceSoundsWithButtons(frontHtml));
                    backHtml = rewriteLocalImages(replaceSoundsWithButtons(backHtml));

                    const plainFront = stripHtml(frontHtml);
                    const plainBack = stripHtml(backHtml);

                    parsedCards.push({
                        id: cardCounter++,
                        ankiCardId: String(cid),
                        deckName,
                        isAnkiHtml: true,
                        front: plainFront,
                        back: plainBack,
                        frontHtml,
                        backHtml,
                        css: model ? model.css : '',
                        frontAudios,
                        backAudios,
                        status: 'new',
                        streak: 0
                    });

                    subdeckCounts.set(deckName, (subdeckCounts.get(deckName) || 0) + 1);
                }
            }

            if (parsedCards.length === 0) {
                throw new Error('El archivo .apkg no contiene tarjetas legibles.');
            }

            // Build sorted subdeck list
            const subdecks = Array.from(subdeckCounts.entries())
                .map(([name, count]) => ({ name, count }))
                .sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

            // Lazy media resolver backed by the open JSZip instance
            const blobUrlCache = new Map();

            async function getMediaUrl(filename) {
                if (!filename) return null;
                if (blobUrlCache.has(filename)) return blobUrlCache.get(filename);

                let zipKey = mediaByFilename.get(filename);
                if (!zipKey) {
                    try {
                        zipKey = mediaByFilename.get(decodeURIComponent(filename));
                    } catch (_) {}
                }
                if (!zipKey) return null;

                const entry = zip.file(zipKey);
                if (!entry) return null;

                let bytes = await entry.async('uint8array');
                bytes = await maybeDecompressZstd(bytes);
                const blob = new Blob([bytes], { type: guessMimeType(filename) });
                const url = URL.createObjectURL(blob);
                blobUrlCache.set(filename, url);
                return url;
            }

            function dispose() {
                for (const url of blobUrlCache.values()) {
                    try { URL.revokeObjectURL(url); } catch (_) {}
                }
                blobUrlCache.clear();
            }

            return {
                name: deckLabel,
                cards: parsedCards,
                subdecks,
                getMediaUrl,
                dispose
            };
        } finally {
            db.close();
        }
    }

    global.AnkiApkgLoader = {
        parseApkg
    };
})(window);

const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

function createCore() {
    const context = { window: {}, console, TextDecoder, TextEncoder, DataView, ArrayBuffer };
    context.window = context;
    vm.createContext(context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'theme.js'), 'utf8'), context);
    vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'core.js'), 'utf8'), context);
    return context.TRP3;
}

test('personality reads TRP3 PS presets and custom traits without grabbing misc.ST entries', () => {
    const TRP3 = createCore();
    const tokens = [
        'PS', 0x83,
        // Preset entry: ID 3, V2 10 (modern scale 0-20).
        0xa2, 'ID', 3, 'V2', 10,
        // Preset entry using a legacy VA value.
        0xa2, 'ID', 9, 'VA', 3,
        // Custom entry with names, icons, colours and V2.
        0xa7,
        'LT', 'Selfish',
        'RT', 'Altruistic',
        'LI', 'custom_left',
        'RI', 'custom_right',
        'LC', 0xa3, 'r', 1, 'g', 0, 'b', 0,
        'RC', 0xa3, 'r', 0, 'g', 0, 'b', 1,
        'V2', 17,
        // Unrelated misc/style data that previously produced bogus traits.
        'misc', 0xa2,
        'PE', 0x81, 0xa1, 'TI', 'A peek',
        'ST', 0xa6, '3', 2, '2', 2, '4', 0, '7', 2, '6', 2, '8', 3,
        // About template also contains a PS map and must not be confused with traits.
        'about', 0xa1, 'T3', 0xa2, 'PS', 0xa1, 'BK', 1
    ];

    const profile = TRP3.parseTRP3Data(tokens);
    assert.equal(profile.personality.length, 3);

    const [preset, legacy, custom] = profile.personality;
    assert.equal(preset.leftName, 'Forgiving');
    assert.equal(preset.rightName, 'Vindictive');
    assert.equal(preset.value, 10);
    assert.equal(preset.maxValue, 20);
    assert.equal(tokens[preset.valIdx], 10);

    assert.equal(legacy.leftName, 'Cautious');
    assert.equal(legacy.rightName, 'Impulsive');
    assert.equal(legacy.value, 3);
    assert.equal(legacy.maxValue, 6);

    assert.equal(custom.leftName, 'Selfish');
    assert.equal(custom.rightName, 'Altruistic');
    assert.equal(custom.leftIcon, 'custom_left');
    assert.equal(custom.rightIcon, 'custom_right');
    assert.equal(custom.leftColor, '#ff0000');
    assert.equal(custom.rightColor, '#0000ff');
    assert.equal(custom.value, 17);
    assert.equal(custom.maxValue, 20);
    assert.equal(custom.leftNameIdx, tokens.indexOf('Selfish'));
    assert.equal(custom.rightNameIdx, tokens.indexOf('Altruistic'));
    assert.equal(custom.lIcIdx, tokens.indexOf('custom_left'));
    assert.equal(custom.rIcIdx, tokens.indexOf('custom_right'));
    assert.equal(tokens[custom.valIdx], 17);

    assert.equal(TRP3.personalityPercent(10, 20), 50);
    assert.equal(TRP3.personalityPercent(17, 20), 85);
    assert.equal(TRP3.personalityPercent(3, 6), 50);
});

test('character status parses Currently (CU) and OOC information (CO) with edit indices', () => {
    const TRP3 = createCore();
    const tokens = [
        0xa5, 'WU', 1, 'RP', 2, 'v', 24,
        'CO', 'x|| 21+\nx|| PVP Toon',
        'CU', 'Busy'
    ];

    assert.equal(TRP3.state.hideOoc, false);
    const profile = TRP3.parseTRP3Data(tokens);
    assert.equal(profile.currently, 'Busy');
    assert.equal(profile.ooc, 'x|| 21+\nx|| PVP Toon');
    assert.equal(tokens[profile._meta.currentlyIdx], 'Busy');
    assert.equal(tokens[profile._meta.oocIdx], 'x|| 21+\nx|| PVP Toon');
});

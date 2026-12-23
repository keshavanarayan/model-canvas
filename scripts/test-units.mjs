import rhino3dm from 'rhino3dm';
import fs from 'fs';

async function test() {
    try {
        const rhino = await rhino3dm();
        const fileBytes = new Uint8Array(fs.readFileSync('Untitled.3dm'));
        const doc = rhino.File3dm.fromByteArray(fileBytes);
        if (!doc) {
            console.log('Failed to load Untitled.3dm');
            return;
        }
        const settings = doc.settings();
        console.log('settings keys:', Object.keys(settings));
        console.log('settings.modelUnitSystem:', settings.modelUnitSystem);
        if (settings.modelUnitSystem) {
            console.log('modelUnitSystem type:', typeof settings.modelUnitSystem);
            console.log('modelUnitSystem keys:', Object.keys(settings.modelUnitSystem));
            console.log('modelUnitSystem.name:', settings.modelUnitSystem.name);
            console.log('modelUnitSystem.value:', settings.modelUnitSystem.value);
            console.log('modelUnitSystem.constructor.name:', settings.modelUnitSystem.constructor?.name);
        }
        console.log('settings.pageUnitSystem:', settings.pageUnitSystem);
        if (settings.pageUnitSystem) {
            console.log('pageUnitSystem.name:', settings.pageUnitSystem.name);
            console.log('pageUnitSystem.value:', settings.pageUnitSystem.value);
        }
        const strings = doc.strings();
        console.log('strings count:', strings.count);
        for (let i = 0; i < strings.count; i++) {
            console.log('string', i, strings.get(i));
        }
        doc.delete();
    } catch (e) {
        console.error(e);
    }
}
test();

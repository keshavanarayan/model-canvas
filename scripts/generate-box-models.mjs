import rhino3dm from 'rhino3dm';
import fs from 'fs';
import path from 'path';

async function generateBoxModels() {
    console.log('[Generator] Initializing rhino3dm WASM...');
    const rhino = await rhino3dm();

    const outputDir = path.resolve('test-models');
    if (!fs.existsSync(outputDir)) {
        fs.mkdirSync(outputDir, { recursive: true });
    }

    const configs = [
        {
            filename: 'box_mm.3dm',
            unitSystem: rhino.UnitSystem.Millimeters,
            unitLabel: 'Millimeters (mm)',
            dimensions: [1000, 500, 200]
        },
        {
            filename: 'box_in.3dm',
            unitSystem: rhino.UnitSystem.Inches,
            unitLabel: 'Inches (in)',
            dimensions: [24, 12, 6]
        },
        {
            filename: 'box_ft.3dm',
            unitSystem: rhino.UnitSystem.Feet,
            unitLabel: 'Feet (ft)',
            dimensions: [10, 5, 2]
        },
        {
            filename: 'box_m.3dm',
            unitSystem: rhino.UnitSystem.Meters,
            unitLabel: 'Meters (m)',
            dimensions: [2, 1, 0.5]
        }
    ];

    for (const config of configs) {
        const doc = new rhino.File3dm();
        doc.settings().modelUnitSystem = config.unitSystem;

        const [w, l, h] = config.dimensions;
        const mesh = new rhino.Mesh();

        // 8 vertices
        mesh.vertices().add(0, 0, 0);
        mesh.vertices().add(w, 0, 0);
        mesh.vertices().add(w, l, 0);
        mesh.vertices().add(0, l, 0);
        mesh.vertices().add(0, 0, h);
        mesh.vertices().add(w, 0, h);
        mesh.vertices().add(w, l, h);
        mesh.vertices().add(0, l, h);

        // 6 quad faces
        mesh.faces().addQuadFace(0, 1, 2, 3);
        mesh.faces().addQuadFace(4, 5, 6, 7);
        mesh.faces().addQuadFace(0, 1, 5, 4);
        mesh.faces().addQuadFace(1, 2, 6, 5);
        mesh.faces().addQuadFace(2, 3, 7, 6);
        mesh.faces().addQuadFace(3, 0, 4, 7);

        mesh.normals().computeNormals();
        mesh.compact();

        doc.objects().add(mesh, null);

        const writeOptions = new rhino.File3dmWriteOptions();
        writeOptions.version = 7;
        const bytes = typeof doc.toByteArrayOptions === 'function'
            ? doc.toByteArrayOptions(writeOptions)
            : doc.toByteArray();
        const filePath = path.join(outputDir, config.filename);
        fs.writeFileSync(filePath, Buffer.from(bytes));

        console.log(`[Generator] Created ${config.filename} (${config.unitLabel}, Rhino 7) -> ${bytes.byteLength} bytes`);
        if (typeof writeOptions.delete === 'function') {
            writeOptions.delete();
        }
        doc.delete();
        mesh.delete();
    }

    console.log('[Generator] All 4 test models successfully written to test-models/');
}

generateBoxModels().catch(err => {
    console.error('[Generator] Error creating test models:', err);
    process.exit(1);
});

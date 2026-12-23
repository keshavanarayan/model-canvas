/**
 * ── Universal AEC Unit Utilities ──────────────────────────────────────────────
 * Unified module for unit systems, dimension formatting, area/volume conversion,
 * and coordinate display across all CAD formats (Rhino, IFC, SketchUp, Revit).
 */

import type { UnitMode } from './Types';

/**
 * Standard Rhino Unit System Identifiers and their Meter conversion factors.
 */
export const RHINO_UNIT_SYSTEMS: Record<number, { name: string, suffix: string, factor: number }> = {
    0: { name: "None", suffix: "", factor: 1 },
    1: { name: "Microns", suffix: "µm", factor: 1e-6 },
    2: { name: "Millimeters", suffix: "mm", factor: 0.001 },
    3: { name: "Centimeters", suffix: "cm", factor: 0.01 },
    4: { name: "Meters", suffix: "m", factor: 1 },
    5: { name: "Kilometers", suffix: "km", factor: 1000 },
    6: { name: "Microinches", suffix: "µin", factor: 2.54e-8 },
    7: { name: "Mils", suffix: "mil", factor: 2.54e-5 },
    8: { name: "Inches", suffix: "in", factor: 0.0254 },
    9: { name: "Feet", suffix: "ft", factor: 0.3048 },
    10: { name: "Miles", suffix: "mi", factor: 1609.34 },
    11: { name: "CustomUnitSystem", suffix: "custom", factor: 1 },
    12: { name: "Angstroms", suffix: "Å", factor: 1e-10 },
    13: { name: "Nanometers", suffix: "nm", factor: 1e-9 },
    14: { name: "Decimeters", suffix: "dm", factor: 0.1 },
    15: { name: "Dekameters", suffix: "dam", factor: 10 },
    16: { name: "Hectometers", suffix: "hm", factor: 100 },
    17: { name: "Megameters", suffix: "Mm", factor: 1e6 },
    18: { name: "Gigameters", suffix: "Gm", factor: 1e9 },
    19: { name: "Yards", suffix: "yd", factor: 0.9144 },
    20: { name: "PrinterPoints", suffix: "pt", factor: 0.000352778 },
    21: { name: "PrinterPicas", suffix: "pc", factor: 0.00423333 },
    22: { name: "NauticalMiles", suffix: "nm", factor: 1852 },
    23: { name: "AstronomicalUnits", suffix: "au", factor: 1.495979e11 },
    24: { name: "LightYears", suffix: "ly", factor: 9.46073e15 },
    25: { name: "Parsecs", suffix: "pc", factor: 3.085678e16 }
};

/**
 * Format a Meter value into Imperial Ft-In string.
 */
export const formatImperial = (meters: number): string => {
    const totalInches = meters / 0.0254;
    let feet = Math.floor(totalInches / 12);
    let inches = Math.round((totalInches % 12) * 100) / 100;

    if (inches >= 12) {
        feet += 1;
        inches = 0;
    }

    if (feet === 0 && inches === 0) return `0"`;
    if (feet === 0) return `${inches}"`;
    if (inches === 0) return `${feet}'`;
    return `${feet}' ${inches}"`;
};

/**
 * Canonical mapping from unit names and abbreviations to standard openNURBS Unit IDs.
 */
export const RHINO_NAME_TO_UNIT_ID: Record<string, number> = {
    'none': 0,
    'unset': 0,
    'microns': 1,
    'micron': 1,
    'µm': 1,
    'um': 1,
    'millimeters': 2,
    'millimeter': 2,
    'mm': 2,
    'milli': 2,
    'centimeters': 3,
    'centimeter': 3,
    'cm': 3,
    'centi': 3,
    'meters': 4,
    'meter': 4,
    'm': 4,
    'kilometers': 5,
    'kilometer': 5,
    'km': 5,
    'microinches': 6,
    'microinch': 6,
    'µin': 6,
    'mils': 7,
    'mil': 7,
    'inches': 8,
    'inch': 8,
    'in': 8,
    '"': 8,
    'feet': 9,
    'foot': 9,
    'ft': 9,
    "'": 9,
    'miles': 10,
    'mile': 10,
    'mi': 10,
    'customunitsystem': 11,
    'customunits': 11,
    'custom': 11,
    'angstroms': 12,
    'angstrom': 12,
    'å': 12,
    'nanometers': 13,
    'nanometer': 13,
    'nm': 13,
    'decimeters': 14,
    'decimeter': 14,
    'dm': 14,
    'dekameters': 15,
    'dekameter': 15,
    'dam': 15,
    'hectometers': 16,
    'hectometer': 16,
    'hm': 16,
    'megameters': 17,
    'gigameters': 18,
    'yards': 19,
    'yard': 19,
    'yd': 19,
    'printerpoints': 20,
    'pt': 20,
    'printerpicas': 21,
    'pc': 21,
    'nauticalmiles': 22,
    'astronomicalunits': 23,
    'lightyears': 24,
    'parsecs': 25
};

/**
 * Identify the Rhino Unit ID from loader metadata or direct inputs.
 */
export const getUnitIdFromRhino = (val: any): number => {
    if (val === null || val === undefined) return 4;

    // 1. If val is an object (e.g. UnitSystem enum or settings object)
    if (typeof val === 'object') {
        if (typeof val.name === 'string') {
            const cleanName = val.name.toLowerCase().trim();
            if (RHINO_NAME_TO_UNIT_ID[cleanName] !== undefined) {
                return RHINO_NAME_TO_UNIT_ID[cleanName];
            }
        }
        if (typeof val.value === 'number' && RHINO_UNIT_SYSTEMS[val.value]) {
            return val.value;
        }
        if (typeof val.unitSystem === 'number' && RHINO_UNIT_SYSTEMS[val.unitSystem]) {
            return val.unitSystem;
        }
        if (val.unitSystem) {
            return getUnitIdFromRhino(val.unitSystem);
        }
        if (val.modelUnitSystem) {
            return getUnitIdFromRhino(val.modelUnitSystem);
        }
    }

    // 2. If val is a string
    if (typeof val === 'string') {
        const cleanName = val.toLowerCase().trim();
        if (RHINO_NAME_TO_UNIT_ID[cleanName] !== undefined) {
            return RHINO_NAME_TO_UNIT_ID[cleanName];
        }
        for (const id in RHINO_UNIT_SYSTEMS) {
            if (RHINO_UNIT_SYSTEMS[parseInt(id)].name.toLowerCase() === cleanName) {
                return parseInt(id);
            }
        }
    }

    // 3. If val is a number
    if (typeof val === 'number') {
        if (RHINO_UNIT_SYSTEMS[val]) {
            return val;
        }
    }

    return 4; // Default to Meters
};

/**
 * Determine the natural unit display mode for a model unit ID.
 */
export const getDefaultUnitMode = (modelUnitId: number): UnitMode => {
    // 8: Inches, 9: Feet, 10: Miles, 19: Yards
    if (modelUnitId === 8 || modelUnitId === 9 || modelUnitId === 10 || modelUnitId === 19) {
        return 'ft-in';
    }
    // 2: Millimeters
    if (modelUnitId === 2) {
        return 'mm';
    }
    return 'm';
};

/**
 * Format a Meter value (which matches the normalized Three.js world units) based on model units and target mode.
 */
export const formatMeasurement = (valueInMeters: number, modelUnitId: number, currentMode: UnitMode): string => {
    let targetMode = currentMode;
    if (targetMode === 'auto') {
        targetMode = getDefaultUnitMode(modelUnitId);
    }

    if (targetMode === 'mm') return `${(valueInMeters * 1000).toFixed(2)} mm`;
    if (targetMode === 'm') return `${valueInMeters.toFixed(3)} m`;
    if (targetMode === 'ft-in') return formatImperial(valueInMeters);

    const suffix = RHINO_UNIT_SYSTEMS[modelUnitId]?.suffix || "";
    // If we have a custom or unknown unit, we convert back to original units for display with specific suffix
    const factor = RHINO_UNIT_SYSTEMS[modelUnitId]?.factor || 1;
    const originalValue = valueInMeters / factor;
    return `${originalValue.toFixed(2)} ${suffix}`;
};

export interface FormattedQuantities {
    areaStr: string;
    volStr: string;
    volumeStr?: string;
    areaVal: number;
    volVal: number;
    areaSuffix: string;
    volSuffix: string;
}

/**
 * Format area and volume values based on model unit ID and target display mode.
 */
export const formatAreaAndVolume = (
    areaInMetersSq: number,
    volumeInMetersCu: number,
    modelUnitId: number,
    currentMode: UnitMode
): FormattedQuantities => {
    let targetMode = currentMode;
    if (targetMode === 'auto') {
        targetMode = getDefaultUnitMode(modelUnitId);
    }

    let areaVal = areaInMetersSq;
    let areaSuffix = 'm²';
    let volVal = volumeInMetersCu;
    let volSuffix = 'm³';

    if (targetMode === 'mm') {
        areaVal = areaInMetersSq * 1e6;
        areaSuffix = 'mm²';
        volVal = volumeInMetersCu * 1e9;
        volSuffix = 'mm³';
    } else if (targetMode === 'm') {
        areaVal = areaInMetersSq;
        areaSuffix = 'm²';
        volVal = volumeInMetersCu;
        volSuffix = 'm³';
    } else if (targetMode === 'ft-in') {
        areaVal = areaInMetersSq * 10.7639104;
        areaSuffix = 'sq ft';
        volVal = volumeInMetersCu * 35.3146667;
        volSuffix = 'cu ft';
    }

    const volFormatted = `${volVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 })} ${volSuffix}`;
    return {
        areaVal,
        volVal,
        areaSuffix,
        volSuffix,
        areaStr: `${areaVal.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 3 })} ${areaSuffix}`,
        volStr: volFormatted,
        volumeStr: volFormatted
    };
};

/**
 * Formats a 3D coordinate vector or array into a clean comma-separated string.
 */
export const formatCoordinates = (
    point: { x: number; y: number; z: number } | [number, number, number] | number[],
    decimals: number = 2
): string => {
    if (Array.isArray(point)) {
        const [x = 0, y = 0, z = 0] = point;
        return `${Number(x).toFixed(decimals)}, ${Number(y).toFixed(decimals)}, ${Number(z).toFixed(decimals)}`;
    }
    return `${point.x.toFixed(decimals)}, ${point.y.toFixed(decimals)}, ${point.z.toFixed(decimals)}`;
};

/**
 * Formats a distance or length in meters with suffix.
 */
export const formatMeters = (value: number, decimals: number = 3): string => {
    return `${value.toFixed(decimals)} m`;
};

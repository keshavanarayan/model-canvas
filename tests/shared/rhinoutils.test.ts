import { describe, it, expect } from 'vitest';
import { formatMeasurement, formatImperial, getUnitIdFromRhino } from '../../src/shared/RhinoUtils';

describe('rhinoutils', () => {
    describe('formatImperial', () => {
        it('should format 0 meters as 0"', () => {
            expect(formatImperial(0)).toBe('0"');
        });

        it('should format whole feet correctly', () => {
            // 1 foot = 0.3048 meters
            expect(formatImperial(0.3048)).toBe("1'");
        });

        it('should format feet and inches combination', () => {
            // 1.524 meters = 5 feet
            expect(formatImperial(1.524)).toBe("5'");
            // 1.6 meters = 5 feet 2.99 inches
            const formatted = formatImperial(1.6);
            expect(formatted).toContain("5'");
            expect(formatted).toContain('"');
        });
    });

    describe('formatMeasurement', () => {
        it('should format millimeters when mode is mm', () => {
            expect(formatMeasurement(2.5, 4, 'mm')).toBe('2500.00 mm');
        });

        it('should format meters when mode is m', () => {
            expect(formatMeasurement(2.5, 4, 'm')).toBe('2.500 m');
        });

        it('should auto-format to mm when modelUnitId is 2 (Millimeters)', () => {
            expect(formatMeasurement(1.234, 2, 'auto')).toBe('1234.00 mm');
        });

        it('should auto-format to m when modelUnitId is 4 (Meters)', () => {
            expect(formatMeasurement(1.234, 4, 'auto')).toBe('1.234 m');
        });

        it('should auto-format to imperial ft-in when modelUnitId is 8 (Inches) or 9 (Feet)', () => {
            const formattedInches = formatMeasurement(0.3048, 8, 'auto');
            expect(formattedInches).toBe("1'");

            const formattedFeet = formatMeasurement(0.3048, 9, 'auto');
            expect(formattedFeet).toBe("1'");
        });
    });

    describe('getUnitIdFromRhino', () => {
        it('should return number directly if valid unit ID', () => {
            expect(getUnitIdFromRhino(2)).toBe(2);
            expect(getUnitIdFromRhino(4)).toBe(4);
            expect(getUnitIdFromRhino(8)).toBe(8);
            expect(getUnitIdFromRhino(9)).toBe(9);
        });

        it('should extract unitId from object with value', () => {
            expect(getUnitIdFromRhino({ value: 2 })).toBe(2);
            expect(getUnitIdFromRhino({ value: 3 })).toBe(3);
            expect(getUnitIdFromRhino({ value: 8 })).toBe(8);
        });

        it('should extract unitId from object with name', () => {
            expect(getUnitIdFromRhino({ name: 'Millimeters' })).toBe(2);
            expect(getUnitIdFromRhino({ name: 'Inches' })).toBe(8);
            expect(getUnitIdFromRhino({ name: 'Feet' })).toBe(9);
            expect(getUnitIdFromRhino({ name: 'Meters' })).toBe(4);
        });

        it('should resolve by unit name string and abbreviations', () => {
            expect(getUnitIdFromRhino('Millimeters')).toBe(2);
            expect(getUnitIdFromRhino('millimeter')).toBe(2);
            expect(getUnitIdFromRhino('mm')).toBe(2);
            expect(getUnitIdFromRhino('Meters')).toBe(4);
            expect(getUnitIdFromRhino('m')).toBe(4);
            expect(getUnitIdFromRhino('Feet')).toBe(9);
            expect(getUnitIdFromRhino('ft')).toBe(9);
            expect(getUnitIdFromRhino('Inches')).toBe(8);
            expect(getUnitIdFromRhino('in')).toBe(8);
        });

        it('should default to 4 (Meters) for unknown values', () => {
            expect(getUnitIdFromRhino('NonExistentUnit')).toBe(4);
            expect(getUnitIdFromRhino(-999)).toBe(4);
        });
    });
});

import { describe, it, expect } from 'vitest';
import { 
    escapeCsvField, 
    generateIssuesCsvContent, 
    exportReviewReport,
    escapeXml,
    ensureGuid,
    generateBcfVersionXml,
    generateMarkupBcfXml,
    computeCameraVectors,
    generateViewpointBcfvXml,
    generateBcfZip
} from '../../../src/features/comments/reports/ReportExporter';
import type { Comment } from '../../../src/shared/Types';
import { unzipSync, strFromU8 } from 'fflate';

describe('ReportExporter - Issue Exporting Engine', () => {
    describe('escapeCsvField', () => {
        it('handles null, undefined, and empty string', () => {
            expect(escapeCsvField(null)).toBe('');
            expect(escapeCsvField(undefined)).toBe('');
            expect(escapeCsvField('')).toBe('');
        });

        it('returns plain text unmodified when no special characters exist', () => {
            expect(escapeCsvField('Column Wall')).toBe('Column Wall');
            expect(escapeCsvField(42)).toBe('42');
        });

        it('wraps fields with commas in double quotes', () => {
            expect(escapeCsvField('Level 1, Room 102')).toBe('"Level 1, Room 102"');
        });

        it('escapes embedded double quotes by doubling them', () => {
            expect(escapeCsvField('Beam "B-1" check')).toBe('"Beam ""B-1"" check"');
        });

        it('wraps fields containing line breaks in double quotes', () => {
            expect(escapeCsvField('Line 1\nLine 2')).toBe('"Line 1\nLine 2"');
        });
    });

    describe('generateIssuesCsvContent', () => {
        it('generates compliant RFC 4180 CSV with headers and rows', () => {
            const mockComments: Comment[] = [
                {
                    id: 'c-1',
                    project_id: 'p-1',
                    user_id: 'u-1',
                    title: 'Clash between Duct, Pipe',
                    description: 'Clearance is 0.05m "critical"',
                    author_name: 'Architect Bob',
                    author_email: 'bob@example.com',
                    assignee_email: 'mep@example.com',
                    x: 10.5,
                    y: 20.3,
                    z: 3.0,
                    cam_x: 15,
                    cam_y: 25,
                    cam_z: 8,
                    target_x: 10.5,
                    target_y: 20.3,
                    target_z: 3.0,
                    is_completed: false,
                    priority: 'critical',
                    markup_data: '{"lines":[]}',
                    created_at: '2026-10-13T00:00:00.000Z'
                },
                {
                    id: 'c-2',
                    project_id: 'p-1',
                    user_id: 'u-1',
                    title: 'Resolved Foundation Item',
                    description: 'Verified with structural engineer',
                    author_name: 'Engineer Alice',
                    author_email: 'alice@example.com',
                    x: 0,
                    y: 0,
                    z: 0,
                    cam_x: 0,
                    cam_y: 0,
                    cam_z: 0,
                    target_x: 0,
                    target_y: 0,
                    target_z: 0,
                    is_completed: true,
                    priority: 'low',
                    created_at: '2026-10-12T00:00:00.000Z'
                }
            ];

            const csv = generateIssuesCsvContent(mockComments);
            const lines = csv.split('\r\n');

            // Header line
            expect(lines[0]).toBe('Index,Status,Priority,Title,Description,Author,Author Email,Assignee,Created At,Target X,Target Y,Target Z,Camera X,Camera Y,Camera Z,Has 3D Markup');

            // Row 1: Comma and quotes in Title/Description must be escaped
            expect(lines[1]).toContain('1,Open,CRITICAL,"Clash between Duct, Pipe","Clearance is 0.05m ""critical""",Architect Bob,bob@example.com,mep@example.com');
            expect(lines[1]).toContain('Yes');

            // Row 2: Resolved
            expect(lines[2]).toContain('2,Resolved,LOW,Resolved Foundation Item,Verified with structural engineer,Engineer Alice');
            expect(lines[2]).toContain('No');
        });
    });

    describe('BCF 2.1 Export Engine', () => {
        it('escapeXml safely escapes special characters', () => {
            expect(escapeXml(null)).toBe('');
            expect(escapeXml(undefined)).toBe('');
            expect(escapeXml('Duct <100mm> & Pipe "A" \'test\'')).toBe('Duct &lt;100mm&gt; &amp; Pipe &quot;A&quot; &apos;test&apos;');
        });

        it('ensureGuid returns valid UUID v4 format', () => {
            const valid = 'd3b07384-d113-494b-9c60-a4a3501d51a6';
            expect(ensureGuid(valid)).toBe(valid);

            const generated = ensureGuid('custom-id-123');
            expect(generated).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
        });

        it('generateBcfVersionXml produces valid BCF 2.1 version XML', () => {
            const xml = generateBcfVersionXml();
            expect(xml).toContain('Version VersionId="2.1"');
            expect(xml).toContain('<DetailedVersion>2.1</DetailedVersion>');
        });

        it('generateMarkupBcfXml includes topic, author, status, and viewpoints', () => {
            const comment: Comment = {
                id: '11111111-2222-3333-4444-555555555555',
                project_id: 'p-1',
                user_id: 'u-1',
                title: 'Column Clash <North>',
                description: 'Clearance conflict between beam & duct',
                author_name: 'Architect Joe',
                author_email: 'joe@example.com',
                assignee_email: 'engineer@example.com',
                x: 10,
                y: 20,
                z: 5,
                cam_x: 15,
                cam_y: 25,
                cam_z: 10,
                target_x: 10,
                target_y: 20,
                target_z: 5,
                is_completed: false,
                priority: 'critical',
                created_at: '2026-10-15T12:00:00.000Z'
            };

            const markup = generateMarkupBcfXml(
                'Hospital Wing A',
                comment,
                1,
                comment.id,
                'comment-guid-1',
                'viewpoint-guid-1'
            );

            expect(markup).toContain('<Filename>Hospital Wing A</Filename>');
            expect(markup).toContain('Topic Guid="11111111-2222-3333-4444-555555555555" TopicType="Issue" TopicStatus="Active"');
            expect(markup).toContain('<Title>Column Clash &lt;North&gt;</Title>');
            expect(markup).toContain('<Priority>Critical</Priority>');
            expect(markup).toContain('<CreationAuthor>joe@example.com</CreationAuthor>');
            expect(markup).toContain('<AssignedTo>engineer@example.com</AssignedTo>');
            expect(markup).toContain('<Description>Clearance conflict between beam &amp; duct</Description>');
            expect(markup).toContain('<Viewpoint>viewpoint.bcfv</Viewpoint>');
            expect(markup).toContain('<Snapshot>snapshot.png</Snapshot>');
        });

        it('computeCameraVectors computes normalized direction and standard Z-up vector', () => {
            const comment: Comment = {
                id: 'c-test',
                project_id: 'p-1',
                user_id: 'u-1',
                title: 'Test',
                description: 'Test',
                author_name: 'Author',
                author_email: 'test@example.com',
                x: 0,
                y: 10,
                z: 0,
                cam_x: 0,
                cam_y: 0,
                cam_z: 0,
                target_x: 0,
                target_y: 10,
                target_z: 0,
                created_at: '2026-10-15T12:00:00.000Z'
            };

            const { camX, camY, camZ, dirX, dirY, dirZ, upX, upY, upZ, fov } = computeCameraVectors(comment);

            expect(camX).toBe(0);
            expect(camY).toBe(0);
            expect(camZ).toBe(0);
            // Direction along +Y
            expect(dirX).toBeCloseTo(0);
            expect(dirY).toBeCloseTo(1);
            expect(dirZ).toBeCloseTo(0);
            // Up vector along +Z (AEC standard Z-up)
            expect(upX).toBeCloseTo(0);
            expect(upY).toBeCloseTo(0);
            expect(upZ).toBeCloseTo(1);
            expect(fov).toBe(60);
        });

        it('generateViewpointBcfvXml includes perspective camera and clash components', () => {
            const comment: Comment = {
                id: 'c-clash',
                project_id: 'p-1',
                user_id: 'u-1',
                title: 'Beam clash',
                description: 'Clash details',
                author_name: 'Reviewer',
                author_email: 'reviewer@example.com',
                x: 5,
                y: 5,
                z: 5,
                cam_x: 10,
                cam_y: 10,
                cam_z: 8,
                target_x: 5,
                target_y: 5,
                target_z: 5,
                created_at: '2026-10-15T12:00:00.000Z',
                clash_data: {
                    elementA: { uuid: '11111111-aaaa-bbbb-cccc-222222222222', name: 'Beam' },
                    elementB: { nativeId: 'IFC-ELEMENT-3333', name: 'Duct' }
                }
            };

            const xml = generateViewpointBcfvXml(comment, 'vp-guid-1');
            expect(xml).toContain('<PerspectiveCamera>');
            expect(xml).toContain('<CameraViewPoint>');
            expect(xml).toContain('<CameraDirection>');
            expect(xml).toContain('<CameraUpVector>');
            expect(xml).toContain('<FieldOfView>60</FieldOfView>');
            expect(xml).toContain('<Component IfcGuid="11111111-aaaa-bbbb-cccc-222222222222" Selected="true" />');
            expect(xml).toContain('<Component IfcGuid="IFC-ELEMENT-3333" Selected="true" />');
        });

        it('generateBcfZip creates a valid unzippable BCF archive with all files', () => {
            const comment: Comment = {
                id: '22222222-3333-4444-5555-666666666666',
                project_id: 'p-1',
                user_id: 'u-1',
                title: 'Review Note',
                description: 'Verify dimensions',
                author_name: 'Coordinator',
                author_email: 'coord@example.com',
                x: 1,
                y: 2,
                z: 3,
                cam_x: 4,
                cam_y: 5,
                cam_z: 6,
                target_x: 1,
                target_y: 2,
                target_z: 3,
                is_completed: false,
                created_at: '2026-10-15T12:00:00.000Z',
                viewport_snapshot: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
            };

            const zipBytes = generateBcfZip('Office_Tower', [comment]);
            expect(zipBytes).toBeInstanceOf(Uint8Array);
            expect(zipBytes.length).toBeGreaterThan(0);

            // Unzip and verify contents
            const extracted = unzipSync(zipBytes);
            expect(extracted['bcf.version']).toBeDefined();
            const versionStr = strFromU8(extracted['bcf.version']);
            expect(versionStr).toContain('VersionId="2.1"');

            const topicGuid = comment.id;
            expect(extracted[`${topicGuid}/markup.bcf`]).toBeDefined();
            const markupStr = strFromU8(extracted[`${topicGuid}/markup.bcf`]);
            expect(markupStr).toContain('<Title>Review Note</Title>');

            expect(extracted[`${topicGuid}/viewpoint.bcfv`]).toBeDefined();
            expect(extracted[`${topicGuid}/snapshot.png`]).toBeDefined();
            expect(extracted[`${topicGuid}/snapshot.png`].length).toBeGreaterThan(0);
        });
    });
});

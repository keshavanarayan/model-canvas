import { describe, it, expect } from 'vitest';
import { 
    uint8ArrayToDataUrl, 
    parseBcfTopic, 
    parseBcfArchive, 
    parseBcfFile 
} from '../../../src/features/comments/reports/BcfImporter';
import { generateBcfZip } from '../../../src/features/comments/reports/ReportExporter';
import type { Comment } from '../../../src/shared/Types';
import { zipSync, strToU8 } from 'fflate';

describe('BcfImporter - BCF Import Engine', () => {
    describe('uint8ArrayToDataUrl', () => {
        it('returns empty string for empty input', () => {
            expect(uint8ArrayToDataUrl(new Uint8Array(0))).toBe('');
        });

        it('converts byte array to valid base64 data URL', () => {
            const bytes = new Uint8Array([72, 101, 108, 108, 111]); // "Hello"
            const dataUrl = uint8ArrayToDataUrl(bytes, 'image/png');
            expect(dataUrl).toBe('data:image/png;base64,SGVsbG8=');
        });
    });

    describe('parseBcfTopic', () => {
        it('returns null when markupXml is missing', () => {
            const comment = parseBcfTopic('folder-1', {});
            expect(comment).toBeNull();
        });

        it('returns null when markupXml is invalid XML', () => {
            const comment = parseBcfTopic('folder-1', {
                markupXml: '<invalid><unclosed>'
            });
            expect(comment).toBeNull();
        });

        it('parses valid BCF topic with Title, Description, and Priority', () => {
            const markupXml = `<?xml version="1.0" encoding="UTF-8"?>
<Markup>
  <Topic Guid="11111111-2222-3333-4444-555555555555" TopicType="Clash" TopicStatus="Active">
    <Title>Pipe Clash with Column</Title>
    <Priority>High</Priority>
    <CreationDate>2026-05-10T10:00:00Z</CreationDate>
    <CreationAuthor>Architect Alice</CreationAuthor>
    <Description>Adjust sanitary pipe route.</Description>
  </Topic>
</Markup>`;

            const viewpointXml = `<?xml version="1.0" encoding="UTF-8"?>
<VisualizationInfo Guid="22222222-3333-4444-5555-666666666666">
  <PerspectiveCamera>
    <CameraViewPoint>
      <X>10.0</X>
      <Y>20.0</Y>
      <Z>5.0</Z>
    </CameraViewPoint>
    <CameraDirection>
      <X>0.0</X>
      <Y>1.0</Y>
      <Z>0.0</Z>
    </CameraDirection>
    <CameraUpVector>
      <X>0.0</X>
      <Y>0.0</Y>
      <Z>1.0</Z>
    </CameraUpVector>
  </PerspectiveCamera>
</VisualizationInfo>`;

            const comment = parseBcfTopic('topic-folder', {
                markupXml,
                viewpointXml,
                snapshotDataUrl: 'data:image/png;base64,abc'
            }, 'project-123');

            expect(comment).not.toBeNull();
            expect(comment?.id).toBe('11111111-2222-3333-4444-555555555555');
            expect(comment?.project_id).toBe('project-123');
            expect(comment?.title).toBe('Pipe Clash with Column');
            expect(comment?.description).toBe('Adjust sanitary pipe route.');
            expect(comment?.priority).toBe('high');
            expect(comment?.is_completed).toBe(false);
            expect(comment?.author_name).toBe('Architect Alice');
            expect(comment?.cam_x).toBe(10);
            expect(comment?.cam_y).toBe(20);
            expect(comment?.cam_z).toBe(5);
            // Target is 10m forward along direction (0, 1, 0)
            expect(comment?.target_x).toBe(10);
            expect(comment?.target_y).toBe(30);
            expect(comment?.target_z).toBe(5);
            expect(comment?.viewport_snapshot).toBe('data:image/png;base64,abc');
        });

        it('maps resolved status and critical priority correctly', () => {
            const markupXml = `<?xml version="1.0" encoding="UTF-8"?>
<Markup>
  <Topic Guid="33333333-4444-5555-6666-777777777777" TopicStatus="Resolved">
    <Title>Structural Rebar Issue</Title>
    <Priority>Critical</Priority>
    <Description>Fixed on site</Description>
  </Topic>
</Markup>`;

            const comment = parseBcfTopic('folder', { markupXml });
            expect(comment?.is_completed).toBe(true);
            expect(comment?.priority).toBe('critical');
        });

        it('falls back to Comment node text when Description is omitted', () => {
            const markupXml = `<?xml version="1.0" encoding="UTF-8"?>
<Markup>
  <Topic Guid="44444444-5555-6666-7777-888888888888" TopicStatus="Closed">
    <Title>No Description Topic</Title>
  </Topic>
  <Comment>
    <Author>Bob</Author>
    <Comment>Comment line 1</Comment>
  </Comment>
  <Comment>
    <Author>Charlie</Author>
    <Comment>Comment line 2</Comment>
  </Comment>
</Markup>`;

            const comment = parseBcfTopic('folder', { markupXml });
            expect(comment?.is_completed).toBe(true);
            expect(comment?.description).toBe('Comment line 1\nComment line 2');
        });
    });

    describe('parseBcfArchive (Round-Trip with ReportExporter)', () => {
        it('exports and re-imports BCF packages preserving topics and viewpoints', async () => {
            const mockComments: Comment[] = [
                {
                    id: 'aaaaaaaa-1111-4111-8111-111111111111',
                    project_id: 'proj-bcf',
                    user_id: 'user-1',
                    title: 'Duct Interference with Beam',
                    description: 'Reroute HVAC duct 200mm south.',
                    author_name: 'HVAC Engineer',
                    author_email: 'hvac@example.com',
                    x: 15,
                    y: 25,
                    z: 3,
                    cam_x: 10,
                    cam_y: 20,
                    cam_z: 5,
                    target_x: 15,
                    target_y: 25,
                    target_z: 3,
                    created_at: '2026-06-01T12:00:00.000Z',
                    priority: 'critical',
                    is_completed: false
                },
                {
                    id: 'bbbbbbbb-2222-4222-8222-222222222222',
                    project_id: 'proj-bcf',
                    user_id: 'user-2',
                    title: 'Wall Finish Approved',
                    description: 'Color code RAL 9010 confirmed.',
                    author_name: 'Lead Architect',
                    author_email: 'architect@example.com',
                    x: 0,
                    y: 0,
                    z: 0,
                    cam_x: -5,
                    cam_y: -10,
                    cam_z: 2,
                    target_x: 0,
                    target_y: 0,
                    target_z: 0,
                    created_at: '2026-06-02T14:30:00.000Z',
                    priority: 'low',
                    is_completed: true
                }
            ];

            const mockScreenshots = new Map<string, string>();
            mockScreenshots.set('aaaaaaaa-1111-4111-8111-111111111111', 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==');

            // Generate BCF zip package
            const bcfZipBytes = generateBcfZip('Prevue_Project', mockComments, mockScreenshots);
            expect(bcfZipBytes).toBeInstanceOf(Uint8Array);
            expect(bcfZipBytes.length).toBeGreaterThan(0);

            // Import package back
            const imported = parseBcfArchive(bcfZipBytes, 'proj-bcf');
            expect(imported).toHaveLength(2);

            // Verify topic 1
            const item1 = imported.find(c => c.id === 'aaaaaaaa-1111-4111-8111-111111111111');
            expect(item1).toBeDefined();
            expect(item1?.title).toBe('Duct Interference with Beam');
            expect(item1?.description).toBe('Reroute HVAC duct 200mm south.');
            expect(item1?.priority).toBe('critical');
            expect(item1?.is_completed).toBe(false);
            expect(item1?.cam_x).toBeCloseTo(10, 2);
            expect(item1?.cam_y).toBeCloseTo(20, 2);
            expect(item1?.cam_z).toBeCloseTo(5, 2);
            expect(item1?.viewport_snapshot).toBeDefined();

            // Verify topic 2
            const item2 = imported.find(c => c.id === 'bbbbbbbb-2222-4222-8222-222222222222');
            expect(item2).toBeDefined();
            expect(item2?.title).toBe('Wall Finish Approved');
            expect(item2?.priority).toBe('low');
            expect(item2?.is_completed).toBe(true);
        });

        it('gracefully skips folders without markup.bcf', () => {
            const zipObj: Record<string, Uint8Array> = {
                'bcf.version': strToU8('<?xml version="1.0"?><Version VersionId="2.1"/>'),
                'empty_folder/readme.txt': strToU8('nothing here')
            };
            const zipBytes = zipSync(zipObj);
            const imported = parseBcfArchive(zipBytes);
            expect(imported).toHaveLength(0);
        });
    });

    describe('parseBcfFile', () => {
        it('reads File object and parses BCF archive correctly', async () => {
            const mockComment: Comment = {
                id: 'cccccccc-3333-4333-8333-333333333333',
                project_id: 'p-file',
                user_id: 'u-1',
                title: 'File Upload Test Topic',
                description: 'Uploaded via File API',
                x: 0,
                y: 0,
                z: 0,
                cam_x: 0,
                cam_y: -10,
                cam_z: 10,
                target_x: 0,
                target_y: 0,
                target_z: 0,
                created_at: new Date().toISOString(),
                priority: 'medium',
                is_completed: false
            };

            const zipBytes = generateBcfZip('Test_Project', [mockComment], new Map());
            const file = new File([zipBytes], 'clashes.bcfzip', { type: 'application/zip' });

            const imported = await parseBcfFile(file, 'p-file');
            expect(imported).toHaveLength(1);
            expect(imported[0].title).toBe('File Upload Test Topic');
            expect(imported[0].id).toBe('cccccccc-3333-4333-8333-333333333333');
        });
    });
});

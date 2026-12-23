import type { Comment } from '../../../shared/Types';
import { zipSync, strToU8 } from 'fflate';

/**
 * Minimal 1x1 transparent PNG fallback byte array.
 */
const FALLBACK_1X1_PNG = new Uint8Array([
    137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 0, 1,
    0, 0, 0, 1, 8, 6, 0, 0, 0, 31, 21, 196, 137, 0, 0, 0, 10, 73, 68, 65, 84,
    120, 156, 99, 0, 1, 0, 0, 5, 0, 1, 13, 10, 45, 180, 0, 0, 0, 0, 73, 69, 78,
    68, 174, 66, 96, 130
]);

/**
 * Escapes XML special characters for safe inclusion in XML tags and attributes.
 */
export function escapeXml(val: any): string {
    if (val === null || val === undefined) return '';
    return String(val)
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');
}

/**
 * Ensures an identifier conforms to standard RFC 4122 UUID/GUID format.
 */
export function ensureGuid(input?: string): string {
    if (input && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(input)) {
        return input.toLowerCase();
    }
    if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
        return crypto.randomUUID();
    }
    return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
        const r = (Math.random() * 16) | 0;
        const v = c === 'x' ? r : (r & 0x3) | 0x8;
        return v.toString(16);
    });
}

/**
 * Generates the root bcf.version XML document.
 */
export function generateBcfVersionXml(): string {
    return `<?xml version="1.0" encoding="UTF-8"?>
<Version VersionId="2.1" xsi:noNamespaceSchemaLocation="version.xsd" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance">
  <DetailedVersion>2.1</DetailedVersion>
</Version>`;
}

/**
 * Generates the markup.bcf XML document for an issue topic.
 */
export function generateMarkupBcfXml(
    projectName: string,
    comment: Comment,
    index: number,
    topicGuid: string,
    commentGuid: string,
    viewpointGuid: string
): string {
    const isResolved = Boolean(comment.is_completed);
    const status = isResolved ? 'Resolved' : 'Active';
    const verbalStatus = isResolved ? 'Resolved' : 'Open';
    const rawPriority = comment.priority || 'medium';
    const priority = rawPriority.charAt(0).toUpperCase() + rawPriority.slice(1).toLowerCase();
    const creationDate = comment.created_at
        ? new Date(comment.created_at).toISOString()
        : new Date().toISOString();
    const author = comment.author_email || comment.author_name || 'Anonymous';
    const assigneeTag = comment.assignee_email
        ? `\n    <AssignedTo>${escapeXml(comment.assignee_email)}</AssignedTo>`
        : '';
    const descriptionText = comment.description || '';

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Markup xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="markup.xsd">
  <Header>
    <File IfcProject="" IsExternal="false">
      <Filename>${escapeXml(projectName || 'Project')}</Filename>
      <Date>${creationDate}</Date>
    </File>
  </Header>
  <Topic Guid="${topicGuid}" TopicType="Issue" TopicStatus="${status}">
    <Title>${escapeXml(comment.title || 'Untitled Issue')}</Title>
    <Priority>${escapeXml(priority)}</Priority>
    <Index>${index}</Index>
    <CreationDate>${creationDate}</CreationDate>
    <CreationAuthor>${escapeXml(author)}</CreationAuthor>
    <ModifiedDate>${creationDate}</ModifiedDate>
    <ModifiedAuthor>${escapeXml(author)}</ModifiedAuthor>${assigneeTag}
    <Description>${escapeXml(descriptionText)}</Description>
  </Topic>
  <Comment Guid="${commentGuid}">
    <VerbalStatus>${verbalStatus}</VerbalStatus>
    <Status>${status}</Status>
    <Date>${creationDate}</Date>
    <Author>${escapeXml(author)}</Author>
    <Comment>${escapeXml(descriptionText || comment.title || 'Issue comment')}</Comment>
    <Viewpoint Guid="${viewpointGuid}" />
  </Comment>
  <Viewpoints Guid="${viewpointGuid}">
    <Viewpoint>viewpoint.bcfv</Viewpoint>
    <Snapshot>snapshot.png</Snapshot>
  </Viewpoints>
</Markup>`;
}

/**
 * Computes camera viewpoint position, normalized direction, and up vector for BCF viewpoints.
 */
export function computeCameraVectors(comment: Comment): {
    camX: number;
    camY: number;
    camZ: number;
    dirX: number;
    dirY: number;
    dirZ: number;
    upX: number;
    upY: number;
    upZ: number;
    fov: number;
} {
    const hasCam = comment.cam_x !== undefined && comment.cam_y !== undefined && comment.cam_z !== undefined &&
        !(comment.cam_x === 0 && comment.cam_y === 0 && comment.cam_z === 0 &&
          comment.target_x === 0 && comment.target_y === 0 && comment.target_z === 0);

    const camX = hasCam ? comment.cam_x : (comment.x ?? 0) - 5;
    const camY = hasCam ? comment.cam_y : (comment.y ?? 0) - 5;
    const camZ = hasCam ? comment.cam_z : (comment.z ?? 0) + 5;

    const targetX = hasCam ? (comment.target_x ?? comment.x ?? 0) : (comment.x ?? 0);
    const targetY = hasCam ? (comment.target_y ?? comment.y ?? 0) : (comment.y ?? 0);
    const targetZ = hasCam ? (comment.target_z ?? comment.z ?? 0) : (comment.z ?? 0);

    let dx = targetX - camX;
    let dy = targetY - camY;
    let dz = targetZ - camZ;
    const len = Math.sqrt(dx * dx + dy * dy + dz * dz);

    if (len < 1e-6) {
        dx = 0;
        dy = 1;
        dz = 0;
    } else {
        dx /= len;
        dy /= len;
        dz /= len;
    }

    // Default AEC standard Z-up (+Z Up)
    let upX = 0;
    let upY = 0;
    let upZ = 1;

    if (Math.abs(dz) > 0.999) {
        upX = 0;
        upY = dz > 0 ? -1 : 1;
        upZ = 0;
    } else {
        const rx = dy;
        const ry = -dx;
        const rlen = Math.sqrt(rx * rx + ry * ry);
        if (rlen > 1e-6) {
            const nrx = rx / rlen;
            const nry = ry / rlen;
            upX = nry * dz;
            upY = -nrx * dz;
            upZ = nrx * dy - nry * dx;
            const ulen = Math.sqrt(upX * upX + upY * upY + upZ * upZ);
            if (ulen > 1e-6) {
                upX /= ulen;
                upY /= ulen;
                upZ /= ulen;
            }
        }
    }

    return {
        camX,
        camY,
        camZ,
        dirX: dx,
        dirY: dy,
        dirZ: dz,
        upX,
        upY,
        upZ,
        fov: 60
    };
}

/**
 * Generates the viewpoint.bcfv XML document for an issue topic.
 */
export function generateViewpointBcfvXml(comment: Comment, viewpointGuid: string): string {
    const { camX, camY, camZ, dirX, dirY, dirZ, upX, upY, upZ, fov } = computeCameraVectors(comment);

    let componentsXml = '';
    const clash = comment.clash_data;
    if (clash) {
        const idA = clash.elementA?.uuid || clash.elementA?.nativeId;
        const idB = clash.elementB?.uuid || clash.elementB?.nativeId;
        const compA = idA ? `\n      <Component IfcGuid="${escapeXml(String(idA))}" Selected="true" />` : '';
        const compB = idB ? `\n      <Component IfcGuid="${escapeXml(String(idB))}" Selected="true" />` : '';
        if (compA || compB) {
            componentsXml = `\n    <Selection>${compA}${compB}\n    </Selection>`;
        }
    }

    return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<VisualizationInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:noNamespaceSchemaLocation="visinfo.xsd" Guid="${viewpointGuid}">
  <Components>${componentsXml}
  </Components>
  <PerspectiveCamera>
    <CameraViewPoint>
      <X>${camX.toFixed(4)}</X>
      <Y>${camY.toFixed(4)}</Y>
      <Z>${camZ.toFixed(4)}</Z>
    </CameraViewPoint>
    <CameraDirection>
      <X>${dirX.toFixed(4)}</X>
      <Y>${dirY.toFixed(4)}</Y>
      <Z>${dirZ.toFixed(4)}</Z>
    </CameraDirection>
    <CameraUpVector>
      <X>${upX.toFixed(4)}</X>
      <Y>${upY.toFixed(4)}</Y>
      <Z>${upZ.toFixed(4)}</Z>
    </CameraUpVector>
    <FieldOfView>${fov}</FieldOfView>
  </PerspectiveCamera>
</VisualizationInfo>`;
}

/**
 * Converts a base64 or data URL string to a Uint8Array.
 */
export function dataUrlToUint8Array(dataUrl: string): Uint8Array {
    const commaIdx = dataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    if (typeof atob === 'function') {
        const binaryStr = atob(base64);
        const len = binaryStr.length;
        const bytes = new Uint8Array(len);
        for (let i = 0; i < len; i++) {
            bytes[i] = binaryStr.charCodeAt(i);
        }
        return bytes;
    }
    const globalBuf = (globalThis as any)?.Buffer;
    if (globalBuf && typeof globalBuf.from === 'function') {
        return new Uint8Array(globalBuf.from(base64, 'base64'));
    }
    return new Uint8Array(0);
}

/**
 * Builds the complete in-memory zip archive for BCF 2.1 export.
 */
export function generateBcfZip(
    projectName: string,
    comments: Comment[],
    viewportScreenshots?: Map<string, string>
): Uint8Array {
    const files: Record<string, Uint8Array> = {};

    // 1. Root bcf.version
    files['bcf.version'] = strToU8(generateBcfVersionXml());

    // 2. Each topic folder
    comments.forEach((comment, index) => {
        const topicGuid = ensureGuid(comment.id);
        const commentGuid = ensureGuid();
        const viewpointGuid = ensureGuid();

        // markup.bcf
        const markupXml = generateMarkupBcfXml(
            projectName,
            comment,
            index + 1,
            topicGuid,
            commentGuid,
            viewpointGuid
        );
        files[`${topicGuid}/markup.bcf`] = strToU8(markupXml);

        // viewpoint.bcfv
        const viewpointXml = generateViewpointBcfvXml(comment, viewpointGuid);
        files[`${topicGuid}/viewpoint.bcfv`] = strToU8(viewpointXml);

        // snapshot.png
        const snapshotDataUrl = viewportScreenshots?.get(comment.id) || comment.viewport_snapshot;
        if (snapshotDataUrl && snapshotDataUrl.startsWith('data:image')) {
            try {
                files[`${topicGuid}/snapshot.png`] = dataUrlToUint8Array(snapshotDataUrl);
            } catch (err) {
                console.warn('[BcfExporter] Could not decode snapshot data URL for comment:', comment.id, err);
                files[`${topicGuid}/snapshot.png`] = FALLBACK_1X1_PNG;
            }
        } else {
            files[`${topicGuid}/snapshot.png`] = FALLBACK_1X1_PNG;
        }
    });

    return zipSync(files);
}

/**
 * Exports project issues / comments to a standard BIM Collaboration Format (.bcf) archive.
 */
export async function exportIssuesToBcf(
    projectName: string,
    comments: Comment[],
    viewportScreenshots?: Map<string, string>
): Promise<void> {
    const zipBytes = generateBcfZip(projectName, comments, viewportScreenshots);
    const blob = new Blob([zipBytes as unknown as BlobPart], { type: 'application/octet-stream' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    const cleanName = (projectName || 'Project').replace(/\s+/g, '_');
    link.download = `${cleanName}_Issues.bcf`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
}

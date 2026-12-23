export interface PeerUser {
  id: string;
  name: string;
  email?: string;
  color: string;
  role: 'viewer' | 'presenter';
  joinedAt: number;
}

export interface PeerCameraState {
  position: [number, number, number];
  target: [number, number, number];
  fov: number;
  isOrtho: boolean;
}

export interface PeerPointerState {
  hitPoint: [number, number, number] | null;
  isClicking: boolean;
}

export interface PeerBroadcastPayload {
  userId: string;
  timestamp: number;
  camera: PeerCameraState;
  pointer?: PeerPointerState;
  sectionPlaneZ?: number | null;
}

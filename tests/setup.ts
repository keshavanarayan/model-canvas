import { expect, afterEach, vi } from 'vitest';
import * as matchers from '@testing-library/jest-dom/matchers';

// Mock Supabase
vi.mock('../src/core/Supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getSession: vi.fn(() => Promise.resolve({ data: { session: { user: { id: 'test-user-id', email: 'test@example.com' } } }, error: null })),
      getUser: vi.fn(() => Promise.resolve({ data: { user: { id: 'test-user-id', email: 'test@example.com' } }, error: null })),
      onAuthStateChange: vi.fn(() => ({ data: { subscription: { unsubscribe: vi.fn() } } })),
      signUp: vi.fn(() => Promise.resolve({ data: { session: null, user: null }, error: null })),
      signInWithPassword: vi.fn(() => Promise.resolve({ data: { session: {}, user: {} }, error: null })),
    },
    storage: {
      from: vi.fn(() => ({
        upload: vi.fn(() => Promise.resolve({ data: { path: 'mock-path' }, error: null })),
        remove: vi.fn(() => Promise.resolve({ data: [], error: null })),
      })),
    },
    rpc: vi.fn(() => Promise.resolve({ data: true, error: null })),
    from: vi.fn(() => ({
      select: vi.fn().mockReturnThis(),
      insert: vi.fn(() => Promise.resolve({ error: null })),
      update: vi.fn().mockReturnThis(),
      delete: vi.fn().mockReturnThis(),
      eq: vi.fn().mockReturnThis(),
      single: vi.fn().mockReturnThis(),
    })),
  },
}));

// Mock Mapbox
vi.mock('mapbox-gl', () => ({
  default: {
    Map: vi.fn(() => ({
      on: vi.fn(),
      remove: vi.fn(),
    })),
  },
}));

// Mock Core Managers
vi.mock('../src/core/ProjectManager', () => ({
  ProjectManager: class {
    loadProject = vi.fn().mockResolvedValue(true);
    zoomExtents = vi.fn();
  },
}));

vi.mock('../src/core/AssetManager', () => ({
  AssetManager: class {},
}));

// Mock DOM Utils
vi.mock('../src/shared/DOMUtils', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/shared/DOMUtils')>();
  return {
    ...actual,
    showLoading: vi.fn(),
    hideLoading: vi.fn(),
    updateLoadingManual: vi.fn(),
    getColorForUser: vi.fn(() => '#ff0000'),
    showToast: vi.fn(),
    isMobileViewport: vi.fn(() => false),
    bindModalBackdrop: vi.fn((modal, onClose, triggerButtons = []) => {
      triggerButtons?.forEach((btn: any) => {
        if (btn) btn.onclick = onClose;
      });
    }),
  };
});

// Mock Project Service
const projectServiceMock = {
  saveProject: vi.fn().mockResolvedValue({ id: 'saved-id', name: 'Saved Project' }),
  fetchComments: vi.fn().mockResolvedValue([]),
  getProjectCollaborators: vi.fn().mockResolvedValue([]),
  deleteComment: vi.fn().mockResolvedValue(true),
  updateComment: vi.fn().mockResolvedValue(true),
  getProjectShares: vi.fn().mockResolvedValue([]),
  deleteProject: vi.fn().mockResolvedValue(true),
  removeShare: vi.fn().mockResolvedValue(true),
  updateProject: vi.fn().mockResolvedValue(true),
  shareProject: vi.fn().mockResolvedValue(true),
  revokeAccess: vi.fn().mockResolvedValue(true),
  enablePublicShare: vi.fn().mockResolvedValue({ token: 'test-token' }),
  disablePublicShare: vi.fn().mockResolvedValue(true),
  getStoredLinkedModels: vi.fn(() => []),
  setStoredLinkedModels: vi.fn(),
  getProjectsCache: vi.fn(() => null),
  invalidateProjectsCache: vi.fn(),
  getRemoteFileModifiedTime: vi.fn().mockResolvedValue(null),
};
vi.mock('../src/core/ProjectService', () => projectServiceMock);

// Mock @thatopen/components
vi.mock('@thatopen/components', () => {
  class MockWorld {
    scene = { three: { add: vi.fn(), remove: vi.fn(), traverse: vi.fn() } };
    renderer = { enabled: false, three: { setPixelRatio: vi.fn(), setClearColor: vi.fn() } };
    camera = { three: { position: {} }, controls: { getTarget: vi.fn(), fitToSphere: vi.fn(), enabled: true } };
  }
  return {
    World: MockWorld,
    Worlds: class {
      create = vi.fn(() => new MockWorld());
      delete = vi.fn();
    },
    Components: class {
      get = vi.fn((token: any) => new token());
      init = vi.fn();
    },
    SimpleScene: class {},
    SimpleCamera: class {
      controls = { enabled: true };
    },
    SimpleRenderer: class {
      enabled = false;
      showLogo = true;
      three = { setPixelRatio: vi.fn(), setClearColor: vi.fn() };
      constructor() {}
    },
    OrthoPerspectiveCamera: class {},
    Clipper: class {
      material = { color: { set: vi.fn() } };
      create = vi.fn();
      deleteAll = vi.fn();
    }
  };
});

// Mock CommentManager
vi.mock('../src/features/comments/CommentManager', () => ({
  CommentManager: class {
    onCommentClick = null;
    clear = vi.fn();
    addMarker = vi.fn();
    removeMarker = vi.fn();
    updateMarkerVisibility = vi.fn();
    cancel = vi.fn();
  },
}));

// Mock AuthService
vi.mock('../src/core/AuthService', () => ({
  getCurrentUser: vi.fn().mockResolvedValue({ email: 'test@example.com', name: 'Test User' }),
}));

afterEach(() => {
  vi.clearAllMocks();
  document.body.innerHTML = '';
});

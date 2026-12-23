export const OWNER_EMAIL = ((import.meta as any).env.VITE_OWNER_EMAIL as string) || '';
export const MCP_ENDPOINT_URL = ((import.meta as any).env.VITE_MCP_ENDPOINT_URL as string) || '';

export const CONFIG = {
    // Platform owner email
    OWNER_EMAIL,

    // Mapbox Access Token - Paste your token here
    MAPBOX_TOKEN: (import.meta.env.VITE_MAPBOX_TOKEN as string) || '',
    
    // Default geographic settings
    DEFAULT_COORDS: {
        lon: -122.4194,
        lat: 37.7749,
        alt: 0
    },
    
    // Proxy Settings
    PROXY_BASE: (import.meta.env.VITE_PROXY_BASE as string) || '',

    // Google API Key for public drive access
    GOOGLE_API_KEY: (import.meta.env.VITE_GOOGLE_API_KEY as string) || '',

    // Egnyte Client ID for OAuth
    EGNYTE_CLIENT_ID: (import.meta.env.VITE_EGNYTE_CLIENT_ID as string) || ''
};

export const STORAGE_KEYS = {
    MCP_BRIDGE_MODE: 'prevue_mcp_bridge_mode',
    MCP_REMOTE_URL: 'prevue_mcp_remote_url',
    MCP_AUTH_TOKEN: 'prevue_mcp_auth_token',
    MCP_USER_ACTIVATED: 'prevue_mcp_user_activated',
    TUTORIAL_SEEN: 'prevue_tutorial_seen',
    ZOHO_REGION: 'prevue_zoho_region',
    LINKED_MODELS_PREFIX: 'prevue_linked_models_',
    CUSTOM_LEVELS_PREFIX: 'prevue_custom_levels_',
    ROOM_TAGS_PREFIX: 'prevue_room_tags_',
    GOOGLE_DRIVE_TOKEN: 'prevue_gdrive_token',
    GOOGLE_DRIVE_TOKEN_EXPIRY: 'prevue_gdrive_token_expiry',
    ZOHO_TOKEN: 'prevue_zoho_token',
    EGNYTE_DOMAIN: 'prevue_egnyte_domain',
    EGNYTE_TOKEN: 'prevue_egnyte_token',
    AUTH_SESSION: 'rhinocloudsync-auth-session'
} as const;


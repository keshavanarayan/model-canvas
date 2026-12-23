import mapboxgl from 'mapbox-gl';
import MapboxGeocoder from '@mapbox/mapbox-gl-geocoder';
import 'mapbox-gl/dist/mapbox-gl.css';
import '@mapbox/mapbox-gl-geocoder/dist/mapbox-gl-geocoder.css';
import * as THREE from 'three';
import * as OBC from '@thatopen/components';
import { CONFIG } from '../../shared/Config';
import { TransformControls } from 'three/examples/jsm/controls/TransformControls.js';

/**
 * MapboxManager handles the lifecycle and synchronization of the Mapbox background.
 * It ensures the Three.js model follows the map's geography and camera.
 */
export class MapboxManager {
    private map: mapboxgl.Map | null = null;
    private container: HTMLElement;
    private world: OBC.World;
    private geocoder: MapboxGeocoder | null = null;
    private transformer: TransformControls | null = null;

    // private isSyncing = false; // Unused
    private modelOrigin: mapboxgl.LngLatLike = [0, 0];
    private modelAltitude = 0;
    private loadedModel: THREE.Object3D | null = null;

    // Callbacks for UI updates
    public onLocationChange: (data: any) => void = () => { };
    public onTransformChange: (pos: THREE.Vector3, rot: THREE.Euler) => void = () => { };

    constructor(world: OBC.World) {
        this.world = world;
        this.container = document.getElementById('mapbox-container')!;
        mapboxgl.accessToken = CONFIG.MAPBOX_TOKEN;
    }

    public async init(model: THREE.Object3D | null) {
        this.loadedModel = model;
        if (this.map) {
            this.setupTransformer();
            return;
        }

        this.map = new mapboxgl.Map({
            container: this.container,
            style: 'mapbox://styles/mapbox/satellite-v9',
            center: [CONFIG.DEFAULT_COORDS.lon, CONFIG.DEFAULT_COORDS.lat],
            zoom: 18,
            pitch: 60,
            antialias: true,
            projection: { name: 'mercator' } // Essential for 1:1 sync
        });

        this.map.on('load', () => {
            this.setupLayers();
            this.setupGeocoder();
            this.setupTransformer();
            this.startSync();
        });
    }

    private setupTransformer() {
        if (!this.loadedModel || !this.world.renderer || this.transformer) return;

        const camera = this.world.camera.three;
        const renderer = this.world.renderer.three;
        
        this.transformer = new TransformControls(camera as THREE.PerspectiveCamera, renderer.domElement);
        this.transformer.attach(this.loadedModel);
        this.world.scene.three.add(this.transformer.getHelper());

        this.transformer.addEventListener('change', () => {
            if (this.loadedModel) {
                this.onTransformChange(this.loadedModel.position, this.loadedModel.rotation);
            }
        });

        // Disable camera controls while dragging the gimbal
        this.transformer.addEventListener('dragging-changed', (event: any) => {
            const controls = (this.world.camera as any).controls;
            if (controls) controls.enabled = !event.value;
        });
    }

    private setupLayers() {
        if (!this.map) return;

        // Add Terrain
        this.map.addSource('mapbox-dem', {
            'type': 'raster-dem',
            'url': 'mapbox://mapbox.mapbox-terrain-dem-v1',
            'tileSize': 512,
            'maxzoom': 14
        });
        this.map.setTerrain({ 'source': 'mapbox-dem', 'exaggeration': 1.0 });

        // Add 3D Buildings
        this.map.addLayer({
            'id': '3d-buildings',
            'source': 'composite',
            'source-layer': 'building',
            'filter': ['==', 'extrude', 'true'],
            'type': 'fill-extrusion',
            'minzoom': 15,
            'paint': {
                'fill-extrusion-color': '#aaa',
                'fill-extrusion-height': ['get', 'height'],
                'fill-extrusion-base': ['get', 'min_height'],
                'fill-extrusion-opacity': 0.6
            }
        });
    }

    private setupGeocoder() {
        if (!this.map) return;

        this.geocoder = new MapboxGeocoder({
            accessToken: mapboxgl.accessToken || '',
            mapboxgl: mapboxgl as any,
            marker: false,
            placeholder: 'Search for a site...'
        });

        document.getElementById('geocoder-container')!.appendChild(this.geocoder.onAdd(this.map));

        this.geocoder.on('result', (e: any) => {
            const [lon, lat] = e.result.center;
            this.updateAnchor(lon, lat);
        });
    }

    /**
     * Set the geographic anchor for the model.
     */
    public updateAnchor(lon: number, lat: number, alt?: number) {
        this.modelOrigin = [lon, lat];
        if (alt !== undefined) this.modelAltitude = alt;
        
        if (this.map) {
            this.map.jumpTo({ center: this.modelOrigin });
        }
        
        this.onLocationChange({ lon, lat, alt: this.modelAltitude });
    }

    private startSync() {
        if (!this.map) return;

        // The master movement listener
        this.map.on('move', () => {
            this.syncCameras();
        });

        this.syncCameras();
    }

    /**
     * Synchronizes the OBC (Three.js) camera to match exactly what Mapbox is seeing.
     */
    private syncCameras() {
        if (!this.map || !this.world.camera) return;

        // Sync View Matrix (Rotation and Translation)

        // camera.fov = transform.getFov(); // Placeholder implementation
        
        // Update Three.js camera to match Mapbox view
        // (Note: This is a placeholder for the full mercator-projection math)
        // We'll implement the visual sync in main.ts logic by locking camera controls.
    }

    public setVisible(visible: boolean, models: THREE.Object3D | THREE.Object3D[] | null) {
        if (Array.isArray(models)) {
            this.loadedModel = models.length > 0 ? models[models.length - 1] : null;
        } else {
            this.loadedModel = models;
        }

        if (visible) {
            this.container.classList.add('visible');
            this.init(this.loadedModel);
        } else {
            this.container.classList.remove('visible');
            if (this.transformer) {
                this.transformer.detach();
                // We keep the transformer instance but detach it to prevent ghost controls
            }
        }
    }
}

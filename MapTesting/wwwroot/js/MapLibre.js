window.campusMapLibre = {
    map: null,
    dotNetHelper: null,
    geojsonData: null,
    markers: [],
    routeMarkers: [],
    hoveredBuildingId: null,
    lastRouteCoords: [],
    navMarker: null,
    navAnimId: null,
    isNavigating: false,
    isStreetView: false,

    // Các ô sân quanh Nhà ăn (giữ nền hiển thị nhưng không nhận click hay gắn nhãn)
    ignoredYardIds: new Set([
        'san-nha-an-tay-bac',
        'san-nha-an-dong-bac',
        'san-nha-an-tay',
        'san-nha-an-dong'
    ]),

    init: function (elementId, dotNetHelper) {
        this.dispose();
        this.dotNetHelper = dotNetHelper;

        this.map = new maplibregl.Map({
            container: elementId,
            center: [105.80205, 21.00028],
            zoom: 17.8,
            minZoom: 16.5,
            maxZoom: 22,
            pitch: 50,
            maxPitch: 85, // Mở khóa góc nhìn sát mặt đất (Street View)
            bearing: 0,
            antialias: true,
            style: {
                version: 8,
                sources: {},
                layers: [
                    {
                        id: 'bg',
                        type: 'background',
                        paint: { 'background-color': '#e4e0d5' }
                    }
                ]
            }
        });

        this.map.addControl(new maplibregl.NavigationControl({ visualizePitch: true }));

        this.map.on('load', async () => {
            const response = await fetch('/data/campus-smart-map.json', { cache: 'no-cache' });
            if (!response.ok) {
                console.error('Không tìm thấy file /data/campus-smart-map.json');
                return;
            }
            const geojsonData = await response.json();
            this.geojsonData = geojsonData;

            // 0. Nạp texture từ Texture.js TRƯỚC khi tạo các layer
            const hasTextures = Boolean(window.campusTextures);
            if (hasTextures) {
                window.campusTextures.register(this.map);
            } else {
                console.warn('Chưa nạp Texture.js — đang dùng màu phẳng mặc định.');
            }

            // Ánh sáng xiên tạo chiều sâu khối 3D
            this.map.setLight({
                anchor: 'viewport',
                color: '#fffbeb',
                intensity: 0.45,
                position: [1.5, 210, 45]
            });

            this.map.addSource('campus', {
                type: 'geojson',
                data: geojsonData,
                promoteId: 'id'
            });

            this.map.addSource('route', {
                type: 'geojson',
                data: { type: 'FeatureCollection', features: [] }
            });

            // 1. Lớp sân bãi (vân gạch lát + viền sân)
            this.map.addLayer({
                id: 'campus-yards',
                type: 'fill',
                source: 'campus',
                filter: ['==', ['get', 'category'], 'yard'],
                paint: hasTextures
                    ? { 'fill-pattern': 'pattern-yard', 'fill-opacity': 0.95 }
                    : { 'fill-color': ['coalesce', ['get', 'color'], '#e2e8f0'], 'fill-opacity': 0.9 }
            });

            this.map.addLayer({
                id: 'campus-yards-outline',
                type: 'line',
                source: 'campus',
                filter: ['==', ['get', 'category'], 'yard'],
                paint: {
                    'line-color': '#cbd5e1',
                    'line-width': 1.2
                }
            });

            // 2a. Lớp thảm cỏ (tách riêng vườn hoa để đổ vân cỏ)
            this.map.addLayer({
                id: 'campus-green',
                type: 'fill',
                source: 'campus',
                filter: ['all', ['==', ['get', 'category'], 'green'], ['!=', ['get', 'subCategory'], 'flower_garden']],
                paint: hasTextures
                    ? { 'fill-pattern': 'pattern-grass', 'fill-opacity': 0.92 }
                    : { 'fill-color': ['coalesce', ['get', 'color'], '#4ade80'], 'fill-opacity': 0.65 }
            });

            // 2b. Lớp Vườn hoa (vân hoa nhiều màu)
            this.map.addLayer({
                id: 'campus-flower-garden',
                type: 'fill',
                source: 'campus',
                filter: ['all', ['==', ['get', 'category'], 'green'], ['==', ['get', 'subCategory'], 'flower_garden']],
                paint: hasTextures
                    ? { 'fill-pattern': 'pattern-flowers', 'fill-opacity': 0.95 }
                    : { 'fill-color': ['coalesce', ['get', 'color'], '#ec4899'], 'fill-opacity': 0.85 }
            });

            // 3. Lớp mặt nước (vân sóng nước + viền thành bể)
            this.map.addLayer({
                id: 'campus-water',
                type: 'fill',
                source: 'campus',
                filter: ['==', ['get', 'category'], 'water'],
                paint: hasTextures
                    ? { 'fill-pattern': 'pattern-water', 'fill-opacity': 0.95 }
                    : { 'fill-color': ['coalesce', ['get', 'color'], '#38bdf8'], 'fill-opacity': 0.85 }
            });

            this.map.addLayer({
                id: 'campus-water-outline',
                type: 'line',
                source: 'campus',
                filter: ['==', ['get', 'category'], 'water'],
                paint: {
                    'line-color': '#bae6fd',
                    'line-width': 2
                }
            });

            // 4. Lớp đường 2 lớp co giãn theo tỷ lệ zoom
            this.map.addLayer({
                id: 'campus-roads-casing',
                type: 'line',
                source: 'campus',
                filter: ['==', ['get', 'category'], 'road'],
                layout: { 'line-join': 'round', 'line-cap': 'round' },
                paint: {
                    'line-color': '#d6d3cb',
                    'line-width': [
                        'interpolate', ['exponential', 2], ['zoom'],
                        16, ['match', ['get', 'subCategory'], 'external_road', 7.5, 'main_road', 5, 2.8],
                        20, ['match', ['get', 'subCategory'], 'external_road', 120, 'main_road', 80, 44]
                    ]
                }
            });

            this.map.addLayer({
                id: 'campus-roads',
                type: 'line',
                source: 'campus',
                filter: ['==', ['get', 'category'], 'road'],
                layout: { 'line-join': 'round', 'line-cap': 'round' },
                paint: {
                    'line-color': ['match', ['get', 'subCategory'], 'external_road', '#475569', 'main_road', '#64748b', '#94a3b8'],
                    'line-width': [
                        'interpolate', ['exponential', 2], ['zoom'],
                        16, ['match', ['get', 'subCategory'], 'external_road', 6, 'main_road', 3.8, 2],
                        20, ['match', ['get', 'subCategory'], 'external_road', 96, 'main_road', 60, 32]
                    ]
                }
            });

            this.map.addLayer({
                id: 'campus-roads-dash',
                type: 'line',
                source: 'campus',
                filter: ['==', ['get', 'subCategory'], 'external_road'],
                paint: {
                    'line-color': '#f8fafc',
                    'line-width': ['interpolate', ['exponential', 2], ['zoom'], 16, 1, 20, 6],
                    'line-dasharray': [4, 4]
                }
            });

            // 5. Lớp tuyến chỉ đường Dijkstra (co giãn nhẹ theo zoom)
            this.map.addLayer({
                id: 'campus-route-casing',
                type: 'line',
                source: 'route',
                layout: { 'line-join': 'round', 'line-cap': 'round' },
                paint: {
                    'line-color': '#ffffff',
                    'line-width': ['interpolate', ['linear'], ['zoom'], 16, 6, 20, 14],
                    'line-opacity': 0.92
                }
            });

            this.map.addLayer({
                id: 'campus-route-line',
                type: 'line',
                source: 'route',
                layout: { 'line-join': 'round', 'line-cap': 'round' },
                paint: {
                    'line-color': '#ef4444',
                    'line-width': ['interpolate', ['linear'], ['zoom'], 16, 3.5, 20, 8],
                    'line-dasharray': [2, 1.5]
                }
            });

            // 6a. Bóng đổ tòa nhà xuống mặt sân
            this.map.addLayer({
                id: 'campus-building-shadows',
                type: 'fill',
                source: 'campus',
                filter: ['==', ['get', 'category'], 'building'],
                paint: {
                    'fill-color': '#0f172a',
                    'fill-opacity': 0.22,
                    'fill-translate': [6, 6],
                    'fill-translate-anchor': 'viewport'
                }
            });

            // 6b. Thân tòa nhà 3D có mặt tiền phân tầng & cửa sổ
            this.map.addLayer({
                id: 'campus-buildings-3d',
                type: 'fill-extrusion',
                source: 'campus',
                filter: ['==', ['get', 'category'], 'building'],
                paint: hasTextures
                    ? {
                        'fill-extrusion-pattern': [
                            'match', ['get', 'subCategory'],
                            'admin', 'facade-admin',
                            'academic', 'facade-academic',
                            'dining', 'facade-dining',
                            'medical', 'facade-medical',
                            'sports', 'facade-sports',
                            'parking', 'facade-parking',
                            'monument', 'facade-monument',
                            'facade-default'
                        ],
                        'fill-extrusion-height': ['coalesce', ['get', 'height'], 8],
                        'fill-extrusion-base': 0,
                        'fill-extrusion-opacity': 0.96,
                        'fill-extrusion-vertical-gradient': true
                    }
                    : {
                        'fill-extrusion-color': ['coalesce', ['get', 'color'], '#3b82f6'],
                        'fill-extrusion-height': ['coalesce', ['get', 'height'], 8],
                        'fill-extrusion-base': 0,
                        'fill-extrusion-opacity': 0.94,
                        'fill-extrusion-vertical-gradient': true
                    }
            });

            // 6c. Mái nhà tách biệt trên đỉnh (+0.9m) & sáng vàng khi di chuột qua
            this.map.addLayer({
                id: 'campus-building-roofs',
                type: 'fill-extrusion',
                source: 'campus',
                filter: ['==', ['get', 'category'], 'building'],
                paint: {
                    'fill-extrusion-color': [
                        'case',
                        ['boolean', ['feature-state', 'hover'], false],
                        '#facc15',
                        [
                            'match', ['get', 'subCategory'],
                            'admin', '#1e3a8a',
                            'dining', '#b91c1c',
                            'medical', '#991b1b',
                            'sports', '#0e7490',
                            'monument', '#b45309',
                            'parking', '#5b21b6',
                            '#e2e8f0'
                        ]
                    ],
                    'fill-extrusion-base': ['coalesce', ['get', 'height'], 8],
                    'fill-extrusion-height': ['+', ['coalesce', ['get', 'height'], 8], 0.9],
                    'fill-extrusion-opacity': 0.98
                }
            });

            // 7. Lớp Cổng ra vào
            this.map.addLayer({
                id: 'campus-gates',
                type: 'circle',
                source: 'campus',
                filter: ['==', ['get', 'category'], 'gate'],
                paint: {
                    'circle-radius': ['interpolate', ['linear'], ['zoom'], 16, 7, 20, 12],
                    'circle-color': '#16a34a',
                    'circle-stroke-width': 2.5,
                    'circle-stroke-color': '#ffffff'
                }
            });

            // 8. Gắn nhãn tên cho tòa nhà, cổng và các khu vực tiêu biểu
            this._renderMarkers(geojsonData);

            // 9. Khóa khung nhìn vào khuôn viên & phóng vừa khít
            if (geojsonData.metadata?.bounds) {
                const [[minLng, minLat], [maxLng, maxLat]] = geojsonData.metadata.bounds;
                const pad = 0.0012;

                this.map.setMaxBounds([
                    [minLng - pad, minLat - pad],
                    [maxLng + pad, maxLat + pad]
                ]);

                this.map.fitBounds(geojsonData.metadata.bounds, {
                    padding: 12,
                    pitch: 50,
                    duration: 0
                });
            }

            // 10. Click vào tòa nhà / mái / cổng / sân / mặt nước -> gọi Dialog Blazor
            const interactiveLayers = ['campus-building-roofs', 'campus-buildings-3d', 'campus-gates', 'campus-yards', 'campus-water'];

            this.map.on('click', (e) => {
                const features = this.map.queryRenderedFeatures(e.point, { layers: interactiveLayers });
                const target = features.find(f => !this.ignoredYardIds.has(f.properties?.id));
                if (!target) return;

                if (this.dotNetHelper) {
                    this.dotNetHelper.invokeMethodAsync('OnLocationSelected', target.properties.id);
                }
            });

            // Hiệu ứng con trỏ & làm sáng mái tòa nhà khi hover
            this.map.on('mousemove', (e) => {
                const features = this.map.queryRenderedFeatures(e.point, { layers: interactiveLayers });
                const target = features.find(f => !this.ignoredYardIds.has(f.properties?.id));
                this.map.getCanvas().style.cursor = target ? 'pointer' : '';

                const buildingHit = features.find(f => f.properties?.category === 'building');
                const nextHoverId = buildingHit ? buildingHit.properties.id : null;

                if (this.hoveredBuildingId !== nextHoverId) {
                    if (this.hoveredBuildingId) {
                        this.map.setFeatureState({ source: 'campus', id: this.hoveredBuildingId }, { hover: false });
                    }
                    if (nextHoverId) {
                        this.map.setFeatureState({ source: 'campus', id: nextHoverId }, { hover: true });
                    }
                    this.hoveredBuildingId = nextHoverId;
                }
            });
        });
    },

    _renderMarkers: function (geojsonData) {
        this.markers.forEach(m => m.remove());
        this.markers = [];

        const highlightIds = new Set(['san-chao-co', 'san-dieu-lenh-can-bo', 'vuon-hoa', 'be-boi', 'san-tap-lai-xe-t3']);

        geojsonData.features
            .filter(f => {
                const p = f.properties;
                if (!p || !p.name) return false;
                if (this.ignoredYardIds.has(p.id)) return false;
                return p.category === 'building' || p.category === 'gate' || highlightIds.has(p.id);
            })
            .forEach(f => {
                const p = f.properties;
                const coord = p.center || (f.geometry.type === 'Point' ? f.geometry.coordinates : null);
                if (!coord) return;

                const label = document.createElement('div');
                label.textContent = p.name;

                const isGate = p.category === 'gate';
                const isBuilding = p.category === 'building';
                const accent = p.color || '#3b82f6';

                label.style.cssText = isGate
                    ? 'background:#16a34a;color:#fff;padding:2px 8px;border-radius:999px;font-size:11px;font-weight:700;pointer-events:none;white-space:nowrap;border:1.5px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,0.3);'
                    : isBuilding
                        ? `background:rgba(15,23,42,0.86);color:#fff;padding:2px 6px;border-radius:4px;border-left:3px solid ${accent};font-size:11px;font-weight:600;pointer-events:none;white-space:nowrap;box-shadow:0 2px 5px rgba(0,0,0,0.28);`
                        : 'background:rgba(255,255,255,0.92);color:#334155;padding:1px 6px;border-radius:4px;font-size:10px;font-weight:600;pointer-events:none;white-space:nowrap;border:1px solid #cbd5e1;box-shadow:0 1px 3px rgba(0,0,0,0.12);';

                const marker = new maplibregl.Marker({ element: label })
                    .setLngLat(coord)
                    .addTo(this.map);

                this.markers.push(marker);
            });
    },

    flyTo: function (lng, lat) {
        if (!this.map) return;
        this.map.flyTo({ center: [lng, lat], zoom: 19.6, pitch: 55, duration: 900 });
    },

    flyToId: function (featureId) {
        if (!this.map || !this.geojsonData) return;
        const f = this.geojsonData.features.find(x => x.properties?.id === featureId);
        if (f?.properties?.center) {
            this.flyTo(f.properties.center[0], f.properties.center[1]);
        }
    },

    setPitch: function (pitch) {
        if (!this.map) return;
        if (pitch === 0) this.isStreetView = false;
        this.map.easeTo({ pitch: pitch, duration: 500 });
    },

    drawRoute: function (coordinates) {
        this.clearRoute();
        if (!this.map || !coordinates || coordinates.length < 2) return;
        this.lastRouteCoords = coordinates;

        this.map.getSource('route').setData({
            type: 'FeatureCollection',
            features: [{
                type: 'Feature',
                properties: {},
                geometry: { type: 'LineString', coordinates: coordinates }
            }]
        });

        const createPin = (coord, text, bg) => {
            const el = document.createElement('div');
            el.textContent = text;
            el.style.cssText =
                `width:26px;height:26px;border-radius:50%;background:${bg};color:#fff;` +
                'font-weight:700;font-size:12px;display:flex;align-items:center;' +
                'justify-content:center;border:2px solid #fff;box-shadow:0 2px 6px rgba(0,0,0,.35);';
            return new maplibregl.Marker({ element: el }).setLngLat(coord).addTo(this.map);
        };

        const start = coordinates[0];
        const end = coordinates[coordinates.length - 1];
        this.routeMarkers.push(createPin(start, 'A', '#16a34a'), createPin(end, 'B', '#dc2626'));

        const bounds = coordinates.reduce(
            (b, c) => b.extend(c),
            new maplibregl.LngLatBounds(start, start)
        );
        this.map.fitBounds(bounds, { padding: 70, maxZoom: 19.5, duration: 750 });
    },

    clearRoute: function () {
        this.stopNavigation(false);
        this.lastRouteCoords = [];
        if (this.map && this.map.getSource('route')) {
            this.map.getSource('route').setData({ type: 'FeatureCollection', features: [] });
        }
        this.routeMarkers.forEach(m => m.remove());
        this.routeMarkers = [];
    },

    // ==================== GÓC NHÌN PHỐ (STREET VIEW 3D) ====================
    toggleStreetView: function () {
        if (!this.map) return false;
        this.isStreetView = !this.isStreetView;

        if (this.isStreetView) {
            this.map.easeTo({
                pitch: 80,
                zoom: Math.max(this.map.getZoom(), 20.3),
                duration: 700
            });
        } else {
            this.map.easeTo({
                pitch: 50,
                bearing: 0,
                zoom: 18.0,
                duration: 700
            });
        }
        return this.isStreetView;
    },

    rotateBy: function (deltaDeg) {
        if (!this.map) return;
        this.map.easeTo({
            bearing: this.map.getBearing() + deltaDeg,
            duration: 350
        });
    },

    zoomBy: function (deltaZoom) {
        if (!this.map) return;
        const target = Math.min(22, Math.max(16.5, this.map.getZoom() + deltaZoom));
        this.map.easeTo({ zoom: target, duration: 250 });
    },

    resetNorth: function () {
        if (!this.map) return;
        this.isStreetView = false;
        this.map.easeTo({ bearing: 0, pitch: 50, duration: 500 });
    },

    // ==================== NAVIGATOR (DẪN ĐƯỜNG KIỂU GOOGLE MAPS) ====================
    _calcBearing: function (p1, p2) {
        const toRad = d => d * Math.PI / 180;
        const toDeg = r => r * 180 / Math.PI;
        const dLon = toRad(p2[0] - p1[0]);
        const lat1 = toRad(p1[1]);
        const lat2 = toRad(p2[1]);
        const y = Math.sin(dLon) * Math.cos(lat2);
        const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLon);
        return (toDeg(Math.atan2(y, x)) + 360) % 360;
    },

    _approxMeters: function (p1, p2) {
        const dx = (p2[0] - p1[0]) * 111320 * Math.cos(p1[1] * Math.PI / 180);
        const dy = (p2[1] - p1[1]) * 110720;
        return Math.hypot(dx, dy);
    },

    _lerpAngle: function (a, b, t) {
        const diff = ((b - a + 540) % 360) - 180;
        return (a + diff * t + 360) % 360;
    },

    startNavigation: function (speedMps = 14) {
        if (!this.map || !this.lastRouteCoords || this.lastRouteCoords.length < 2) return false;
        this.stopNavigation(false);

        const coords = this.lastRouteCoords;
        const segments = [];
        let totalMeters = 0;

        for (let i = 0; i < coords.length - 1; i++) {
            const len = this._approxMeters(coords[i], coords[i + 1]);
            if (len < 0.2) continue;
            segments.push({
                from: coords[i],
                to: coords[i + 1],
                startDist: totalMeters,
                length: len,
                bearing: this._calcBearing(coords[i], coords[i + 1])
            });
            totalMeters += len;
        }
        if (segments.length === 0) return false;

        // Mũi tên dẫn đường xanh kiểu Google Maps
        const el = document.createElement('div');
        el.innerHTML = `<svg width="34" height="34" viewBox="0 0 36 36">
            <circle cx="18" cy="18" r="16" fill="rgba(37,99,235,0.22)"/>
            <polygon points="18,4 28,28 18,22 8,28" fill="#2563EB" stroke="#FFFFFF" stroke-width="2.5" stroke-linejoin="round"/>
        </svg>`;

        this.navMarker = new maplibregl.Marker({
            element: el,
            rotationAlignment: 'map',
            pitchAlignment: 'map'
        })
            .setLngLat(segments[0].from)
            .setRotation(segments[0].bearing)
            .addTo(this.map);

        this.isNavigating = true;
        let traveled = 0;
        let currentBearing = segments[0].bearing;
        let lastTime = performance.now();

        const step = (now) => {
            if (!this.isNavigating || !this.map) return;
            const dt = Math.min(0.1, (now - lastTime) / 1000);
            lastTime = now;
            traveled += speedMps * dt;

            if (traveled >= totalMeters) {
                const lastSeg = segments[segments.length - 1];
                this.navMarker.setLngLat(lastSeg.to);
                this.stopNavigation(true);
                return;
            }

            const seg = segments.find(s => traveled <= s.startDist + s.length) || segments[segments.length - 1];
            const ratio = Math.min(1, Math.max(0, (traveled - seg.startDist) / seg.length));

            const lng = seg.from[0] + (seg.to[0] - seg.from[0]) * ratio;
            const lat = seg.from[1] + (seg.to[1] - seg.from[1]) * ratio;

            currentBearing = this._lerpAngle(currentBearing, seg.bearing, 0.12);

            this.navMarker.setLngLat([lng, lat]);
            this.navMarker.setRotation(seg.bearing);
            this.map.jumpTo({
                center: [lng, lat],
                bearing: currentBearing,
                pitch: 76,
                zoom: 20.2
            });

            this.navAnimId = requestAnimationFrame(step);
        };

        this.navAnimId = requestAnimationFrame(step);
        return true;
    },

    stopNavigation: function (notifyBlazor = true) {
        this.isNavigating = false;
        if (this.navAnimId) {
            cancelAnimationFrame(this.navAnimId);
            this.navAnimId = null;
        }
        if (this.navMarker) {
            this.navMarker.remove();
            this.navMarker = null;
        }
        if (notifyBlazor && this.map) {
            this.map.easeTo({ pitch: 50, bearing: 0, zoom: 18.2, duration: 700 });
        }
        if (notifyBlazor && this.dotNetHelper) {
            this.dotNetHelper.invokeMethodAsync('OnNavigationEnded');
        }
    },

    dispose: function () {
        this.stopNavigation(false);
        this.lastRouteCoords = [];
        this.isStreetView = false;
        this.hoveredBuildingId = null;
        this.markers.forEach(m => m.remove());
        this.markers = [];
        this.routeMarkers.forEach(m => m.remove());
        this.routeMarkers = [];
        if (this.map) {
            this.map.remove();
            this.map = null;
        }
    }
};
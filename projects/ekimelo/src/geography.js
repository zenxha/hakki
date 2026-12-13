/**
 * Simplified real-coordinate Central Tokyo geographic layer for EkiMelo:
 * Tokyo Bay shoreline, reclaimed waterfront islands (Tsukishima, Toyosu, Odaiba,
 * Shinagawa/Oi wharves), major rivers (Sumida, Arakawa, Kanda, Meguro, Tama),
 * Imperial Palace moats & ponds, and major green grounds.
 *
 * All coordinates are WGS84 [lng, lat] projected through the exact same
 * equirectangular local projection used for the MLIT N02-25 rail geometry.
 */

export const REF_LNG = 139.742;
export const REF_LAT = 35.682;
export const COS_LAT = Math.cos((REF_LAT * Math.PI) / 180);
export const PROJ_SCALE = 5600; // world units per degree lat

export function project(lng, lat) {
  return {
    x: (lng - REF_LNG) * COS_LAT * PROJ_SCALE,
    y: -(lat - REF_LAT) * PROJ_SCALE,
  };
}

export function coordsToWorldPoints(coords) {
  return coords.map(([lng, lat]) => project(lng, lat));
}

export function coordsToSvgPath(coords, closed = false) {
  if (!coords || coords.length < 2) return '';
  let d = '';
  for (let i = 0; i < coords.length; i++) {
    const p = project(coords[i][0], coords[i][1]);
    d += (i === 0 ? 'M' : 'L') + p.x.toFixed(1) + ',' + p.y.toFixed(1);
  }
  return closed ? d + 'Z' : d;
}

/**
 * Tokyo Bay outer water basin (southeast / east of the mainland shoreline).
 * Mainland western coastline traces accurately east of Haneda → Omori →
 * Shinagawa → Tamachi/Shibaura → Hamamatsucho/Takeshiba → Tsukiji →
 * Sumida mouth → Koto → Kasai / Urayasu.
 */
export const TOKYO_BAY_POLYGON = [
  // Mainland shoreline from south (Kawasaki/Haneda) moving north along the bay
  [139.742, 35.470],
  [139.760, 35.515],
  [139.778, 35.545], // Haneda peninsula tip
  [139.766, 35.560],
  [139.748, 35.575], // Omori / Heiwajima coast
  [139.746, 35.596], // Oi coast
  [139.748, 35.616], // Samezu / Tennozu canal edge
  [139.750, 35.629], // Shinagawa Konan edge (east of JY Shinagawa 139.7385)
  [139.752, 35.639], // Shibaura south
  [139.755, 35.649], // Shibaura east of Tamachi (139.7476)
  [139.763, 35.656], // Takeshiba / Hinode (east of Hamamatsucho 139.757)
  [139.767, 35.662], // Hama-rikyu waterfront
  [139.773, 35.668], // Tsukiji / Kachidoki crossing
  [139.784, 35.676], // Sumida river mouth (Shinkawa / Eitai)
  [139.796, 35.670], // Etchujima / Tatsumi inner shore
  [139.818, 35.668], // Shinkiba / Yumenoshima shore
  [139.840, 35.652], // Arakawa mouth
  [139.866, 35.644], // Kasai Rinkai
  [139.905, 35.638], // Urayasu
  [139.990, 35.660], // Chiba inner bay north
  // Far offshore east & south boundary (well outside viewport)
  [140.120, 35.640],
  [140.120, 35.420],
  [139.742, 35.420],
];

/**
 * Deeper inner-bay bathymetry contour band (gives a subtle Japanese hydrographic chart depth).
 */
export const TOKYO_BAY_DEEP_POLYGON = [
  [139.778, 35.500],
  [139.794, 35.552],
  [139.786, 35.588],
  [139.782, 35.612],
  [139.790, 35.630],
  [139.814, 35.638],
  [139.848, 35.632],
  [139.895, 35.622],
  [139.980, 35.632],
  [140.100, 35.610],
  [140.100, 35.440],
  [139.778, 35.440],
];

/**
 * Iconic Tokyo Bay reclaimed islands & piers drawn as land over the bay polygon,
 * naturally carving out the Sumida mouth, Harumi Canal, and Rainbow Bridge channel.
 */
export const RECLAIMED_ISLANDS = [
  {
    id: 'tsukishima-harumi',
    nameJa: '月島・晴海',
    nameEn: 'tsukishima',
    coords: [
      [139.776, 35.668],
      [139.786, 35.673],
      [139.790, 35.666],
      [139.783, 35.654],
      [139.774, 35.656],
      [139.773, 35.663],
    ],
  },
  {
    id: 'toyosu',
    nameJa: '豊洲',
    nameEn: 'toyosu',
    coords: [
      [139.789, 35.661],
      [139.798, 35.664],
      [139.806, 35.655],
      [139.794, 35.645],
      [139.783, 35.648],
    ],
  },
  {
    id: 'odaiba-ariake',
    nameJa: 'お台場・有明',
    nameEn: 'odaiba',
    coords: [
      [139.768, 35.633],
      [139.782, 35.637],
      [139.797, 35.640],
      [139.805, 35.631],
      [139.796, 35.621],
      [139.776, 35.616],
      [139.768, 35.623],
    ],
  },
  {
    id: 'tennozu-shinagawa-wharf',
    nameJa: '品川埠頭',
    nameEn: 'shinagawa wharf',
    coords: [
      [139.753, 35.632],
      [139.761, 35.633],
      [139.763, 35.620],
      [139.755, 35.619],
    ],
  },
  {
    id: 'oi-wharf',
    nameJa: '大井埠頭',
    nameEn: 'oi wharf',
    coords: [
      [139.753, 35.613],
      [139.763, 35.614],
      [139.766, 35.588],
      [139.755, 35.587],
    ],
  },
  {
    id: 'tatsumi-shinkiba',
    nameJa: '辰巳・新木場',
    nameEn: 'shinkiba',
    coords: [
      [139.811, 35.657],
      [139.832, 35.654],
      [139.836, 35.641],
      [139.815, 35.643],
    ],
  },
];

/**
 * Major Tokyo waterways ordered UPSTREAM -> DOWNSTREAM so subtle flowing
 * current particles move naturally toward Tokyo Bay.
 */
export const TOKYO_RIVERS = [
  {
    id: 'sumida',
    nameJa: '隅田川',
    nameEn: 'sumida river',
    width: 8.5,
    flowSpeed: 0.42,
    coords: [
      [139.736, 35.786],
      [139.750, 35.774],
      [139.768, 35.758],
      [139.776, 35.747],
      [139.794, 35.745], // Senju bend
      [139.812, 35.736],
      [139.809, 35.724],
      [139.804, 35.714], // Asakusa
      [139.797, 35.704], // Kuramae
      [139.791, 35.696], // Ryogoku / east of Asakusabashi (139.785)
      [139.789, 35.687], // Hamacho
      [139.786, 35.678], // Eitai
      [139.778, 35.667], // Tsukiji / Tsukishima channel
      [139.769, 35.655], // Bay mouth
    ],
  },
  {
    id: 'arakawa',
    nameJa: '荒川',
    nameEn: 'arakawa river',
    width: 14.0,
    flowSpeed: 0.36,
    coords: [
      [139.726, 35.792],
      [139.756, 35.781],
      [139.788, 35.769],
      [139.816, 35.753],
      [139.832, 35.735],
      [139.845, 35.714],
      [139.850, 35.693],
      [139.848, 35.671],
      [139.844, 35.646], // Tokyo Bay mouth
    ],
  },
  {
    id: 'kanda',
    nameJa: '神田川',
    nameEn: 'kanda river',
    width: 3.4,
    flowSpeed: 0.55,
    coords: [
      [139.635, 35.695], // Suginami
      [139.662, 35.699],
      [139.685, 35.706],
      [139.704, 35.714], // Just north of Takadanobaba (139.705, 35.7127)
      [139.721, 35.712], // Waseda / Edogawabashi
      [139.736, 35.708],
      [139.746, 35.703], // Iidabashi
      [139.755, 35.702], // Suidobashi
      [139.765, 35.7005], // Ochanomizu gorge (right beside 139.7647, 35.6998)
      [139.773, 35.6970], // Manseibashi / Akihabara south
      [139.785, 35.6955], // Asakusabashi south
      [139.790, 35.6950], // Joins Sumida at Yanagibashi
    ],
  },
  {
    id: 'nihonbashi',
    nameJa: '日本橋川',
    nameEn: 'nihonbashi river',
    width: 2.6,
    flowSpeed: 0.45,
    coords: [
      [139.746, 35.702], // Splits from Kanda at Misakicho
      [139.756, 35.694], // Jimbocho / Takebashi
      [139.766, 35.689], // Otemachi north
      [139.774, 35.684], // Nihonbashi
      [139.784, 35.679], // Joins Sumida
    ],
  },
  {
    id: 'meguro',
    nameJa: '目黒川',
    nameEn: 'meguro river',
    width: 2.6,
    flowSpeed: 0.50,
    coords: [
      [139.675, 35.655], // Ikejiri
      [139.696, 35.646], // Nakameguro
      [139.711, 35.635], // Meguro (west of 139.7155, 35.6331)
      [139.722, 35.625], // Gotanda (139.7246, 35.6265)
      [139.730, 35.621], // Osaki (139.7282, 35.6202)
      [139.741, 35.619], // Kita-Shinagawa
      [139.750, 35.618], // Tennozu / Tokyo Bay
    ],
  },
  {
    id: 'tama',
    nameJa: '多摩川',
    nameEn: 'tama river',
    width: 10.5,
    flowSpeed: 0.34,
    coords: [
      [139.590, 35.622],
      [139.627, 35.612], // Futako-Tamagawa
      [139.660, 35.588], // Maruko
      [139.694, 35.558], // Kamata south
      [139.732, 35.542],
      [139.772, 35.535], // Haneda mouth
    ],
  },
];

/**
 * Imperial Palace moats, outer moat (Yotsuya–Iidabashi), and Shinobazu Pond.
 */
export const TOKYO_MOATS = [
  {
    id: 'palace-inner-moat',
    nameJa: '皇居内濠',
    width: 3.0,
    closed: true,
    coords: [
      [139.748, 35.691], // Chidorigafuchi north
      [139.754, 35.692], // Takebashi
      [139.760, 35.689], // Otemon
      [139.760, 35.682], // Wadakura / Babasaki
      [139.759, 35.676], // Hibiya moat
      [139.751, 35.677], // Sakuradamon
      [139.746, 35.681], // Hanzomon
      [139.745, 35.687], // Chidorigafuchi
    ],
  },
  {
    id: 'sotobori',
    nameJa: '外濠',
    width: 2.3,
    closed: false,
    coords: [
      [139.731, 35.685], // Yotsuya (right by JC Yotsuya)
      [139.736, 35.691], // Ichigaya
      [139.743, 35.699], // Iidabashi
      [139.746, 35.702], // Meets Kanda River
    ],
  },
];

export const TOKYO_PONDS = [
  {
    id: 'shinobazu-pond',
    nameJa: '不忍池',
    coords: [
      [139.769, 35.714],
      [139.772, 35.715],
      [139.773, 35.711],
      [139.770, 35.710],
      [139.768, 35.712],
    ],
  },
];

/**
 * Major Central Tokyo green grounds (Imperial Palace, Meiji Shrine / Yoyogi,
 * Shinjuku Gyoen, Ueno Park, Akasaka Estate, Hama-rikyu, Rikugien, Shiba Park).
 */
export const TOKYO_PARKS = [
  {
    id: 'imperial-palace',
    nameJa: '皇居',
    nameEn: 'imperial palace',
    sakura: false,
    coords: [
      [139.748, 35.691],
      [139.754, 35.692],
      [139.760, 35.689],
      [139.760, 35.682],
      [139.759, 35.677],
      [139.751, 35.677],
      [139.746, 35.681],
      [139.745, 35.687],
    ],
  },
  {
    id: 'yoyogi-meiji',
    nameJa: '明治神宮・代々木公園',
    nameEn: 'meiji shrine / yoyogi',
    sakura: true,
    coords: [
      [139.692, 35.680],
      [139.699, 35.681],
      [139.701, 35.674], // Right beside Harajuku (139.7026, 35.6713)
      [139.700, 35.668],
      [139.693, 35.668],
      [139.690, 35.673],
    ],
  },
  {
    id: 'shinjuku-gyoen',
    nameJa: '新宿御苑',
    nameEn: 'shinjuku gyoen',
    sakura: true,
    coords: [
      [139.707, 35.688],
      [139.715, 35.688],
      [139.716, 35.682],
      [139.708, 35.682],
    ],
  },
  {
    id: 'akasaka-estate',
    nameJa: '赤坂御用地',
    nameEn: 'akasaka estate',
    sakura: false,
    coords: [
      [139.725, 35.682],
      [139.733, 35.682],
      [139.734, 35.676],
      [139.726, 35.676],
    ],
  },
  {
    id: 'ueno-park',
    nameJa: '上野恩賜公園',
    nameEn: 'ueno park',
    sakura: true,
    coords: [
      [139.768, 35.720],
      [139.775, 35.720], // Just west of Ueno (139.7767, 35.713)
      [139.775, 35.711],
      [139.768, 35.710],
    ],
  },
  {
    id: 'hamarikyu',
    nameJa: '浜離宮',
    nameEn: 'hama-rikyu',
    sakura: false,
    coords: [
      [139.761, 35.663],
      [139.766, 35.662],
      [139.765, 35.657],
      [139.761, 35.658],
    ],
  },
  {
    id: 'shiba-park',
    nameJa: '芝公園',
    nameEn: 'shiba park',
    sakura: false,
    coords: [
      [139.744, 35.659],
      [139.751, 35.658],
      [139.751, 35.653],
      [139.745, 35.653],
    ],
  },
  {
    id: 'rikugien',
    nameJa: '六義園',
    nameEn: 'rikugien',
    sakura: true,
    coords: [
      [139.744, 35.735],
      [139.749, 35.735], // Just south of Komagome (139.7474, 35.7364)
      [139.749, 35.731],
      [139.744, 35.731],
    ],
  },
];

/**
 * Quiet cartographic labels placed in open geographic space.
 * `minZoom` supports zoom-aware LOD so zoomed-out view remains uncluttered.
 */
export const GEO_LABELS = [
  { id: 'lbl-palace', text: '皇居', sub: 'imperial palace', lng: 139.7528, lat: 35.6852, kind: 'park', minZoom: 0 },
  { id: 'lbl-bay', text: '東京湾', sub: 'tokyo bay', lng: 139.828, lat: 35.636, kind: 'water', minZoom: 0 },
  { id: 'lbl-sumida', text: '隅田川', sub: 'sumida', lng: 139.804, lat: 35.706, kind: 'water', minZoom: 0.72 },
  { id: 'lbl-kanda', text: '神田川', sub: 'kanda', lng: 139.734, lat: 35.712, kind: 'water', minZoom: 0.95 },
  { id: 'lbl-arakawa', text: '荒川', sub: 'arakawa', lng: 139.856, lat: 35.702, kind: 'water', minZoom: 0.65 },
  { id: 'lbl-meguro', text: '目黒川', sub: 'meguro', lng: 139.691, lat: 35.647, kind: 'water', minZoom: 1.05 },
  { id: 'lbl-yoyogi', text: '代々木公園', sub: 'yoyogi', lng: 139.6955, lat: 35.674, kind: 'park', minZoom: 0.85 },
  { id: 'lbl-ueno-park', text: '上野公園', sub: 'ueno park', lng: 139.7715, lat: 35.717, kind: 'park', minZoom: 1.05 },
  { id: 'lbl-gyoen', text: '新宿御苑', sub: 'gyoen', lng: 139.7115, lat: 35.685, kind: 'park', minZoom: 1.15 },
  { id: 'lbl-odaiba', text: 'お台場', sub: 'odaiba', lng: 139.784, lat: 35.627, kind: 'land', minZoom: 0.8 },
];

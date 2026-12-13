import type { DialTarget, Lang } from '../types.ts';

export interface GoldenConceptSpec {
  id: string;
  label: string;
  description: string;
  blockedRoots: string[];
}

export interface GoldenCentroidCase {
  id: string;
  mode: 'centroid';
  lang: Lang;
  targets: GoldenConceptSpec[];
  traps: GoldenConceptSpec[];
  budget: number;
  phraseA: string;
  phraseB: string;
  rationale: string;
}

export interface GoldenDialsCase {
  id: string;
  mode: 'dials';
  lang: Lang;
  scenarioPrompt: string;
  contextAnchor: string;
  clicheBaseline: string;
  dials: DialTarget[];
  phraseA: string;
  phraseB: string;
  rationale: string;
}

export interface GoldenQuickDrawCase {
  id: string;
  mode: 'quickdraw';
  lang: Lang;
  prompt: string;
  compromiseWords: string[];
  bullseyes: string[];
  closeHits: string[];
  phraseA: string;
  phraseB: string;
  rationale: string;
}

export type GoldenCase =
  | GoldenCentroidCase
  | GoldenDialsCase
  | GoldenQuickDrawCase;

/**
 * Bilingual Golden Benchmark dataset: 42 unambiguous human-judgment pairwise cases (21 EN + 21 JA)
 * across all three modes (14 Centroid + Traps, 14 Pragmatic Dials, 14 Quick-Draw Nuance).
 * In every case, `phraseA` is strictly superior to `phraseB`.
 */
export const GOLDEN_CASES: GoldenCase[] = [
  /* ============================================================================
   * CENTROID + TRAPS — EN (7 cases)
   * ============================================================================ */
  {
    id: 'gc-en-01',
    mode: 'centroid',
    lang: 'en',
    targets: [
      {
        id: 'coffee',
        label: 'Coffee',
        description: 'Warm brewed roasted beans, espresso aroma, cafe mug',
        blockedRoots: ['coffee', 'espresso', 'caffeine'],
      },
      {
        id: 'rainstorm',
        label: 'Rainstorm',
        description: 'Heavy falling rain, wet glass, stormy gray sky',
        blockedRoots: ['rain', 'storm', 'downpour'],
      },
    ],
    traps: [
      {
        id: 'office',
        label: 'Office',
        description: 'Corporate desk, cubicles, spreadsheets, fluorescent workplace',
        blockedRoots: ['office', 'desk', 'cubicle'],
      },
    ],
    budget: 7,
    phraseA: 'steaming dark roast beside a drenched window',
    phraseB: 'stale breakroom brew during a cubicle meeting',
    rationale: 'Phrase A vividly hits both Coffee and Rainstorm within budget without forbidden roots; Phrase B walks straight into the Office trap and misses Rainstorm.',
  },
  {
    id: 'gc-en-02',
    mode: 'centroid',
    lang: 'en',
    targets: [
      {
        id: 'nostalgia',
        label: 'Nostalgia',
        description: 'Bittersweet longing for cherished childhood or past moments',
        blockedRoots: ['nostalg', 'memory', 'reminisc'],
      },
      {
        id: 'summer',
        label: 'Summer',
        description: 'Warm July evenings, sun-drenched afternoons, cicadas and fireflies',
        blockedRoots: ['summer', 'july', 'august'],
      },
    ],
    traps: [
      {
        id: 'grief',
        label: 'Grief',
        description: 'Deep mourning, funeral sorrow, bereavement and weeping',
        blockedRoots: ['grief', 'mourn', 'funeral'],
      },
    ],
    budget: 7,
    phraseA: 'faded polaroids of warm firefly evenings',
    phraseB: 'weeping softly at a dark autumn funeral',
    rationale: 'Phrase A captures warm nostalgic summer evenings cleanly; Phrase B triggers the Grief trap and misses Summer entirely.',
  },
  {
    id: 'gc-en-03',
    mode: 'centroid',
    lang: 'en',
    targets: [
      {
        id: 'ocean',
        label: 'Ocean',
        description: 'Vast salt water, blue horizon, open sea tides',
        blockedRoots: ['ocean', 'sea', 'wave'],
      },
      {
        id: 'silence',
        label: 'Silence',
        description: 'Complete stillness, hushed calm, absence of noise',
        blockedRoots: ['silen', 'quiet', 'mute'],
      },
    ],
    traps: [
      {
        id: 'shipwreck',
        label: 'Shipwreck',
        description: 'Sinking vessel, drowning sailors, maritime disaster',
        blockedRoots: ['shipwreck', 'sink', 'drown'],
      },
    ],
    budget: 6,
    phraseA: 'still horizon over glassy blue tides',
    phraseB: 'screaming sailors drowning in shattered hulls',
    rationale: 'Phrase A blends serene ocean imagery with stillness; Phrase B lands directly on the Shipwreck trap and contradicts Silence.',
  },
  {
    id: 'gc-en-04',
    mode: 'centroid',
    lang: 'en',
    targets: [
      {
        id: 'library',
        label: 'Library',
        description: 'Quiet stacks of books, reading rooms, paper pages',
        blockedRoots: ['librar', 'bookshelf', 'librarian'],
      },
      {
        id: 'midnight',
        label: 'Midnight',
        description: 'Late night hours around 12am when the world sleeps',
        blockedRoots: ['midnight', 'night', 'nocturnal'],
      },
    ],
    traps: [
      {
        id: 'horror',
        label: 'Horror',
        description: 'Ghosts, haunted houses, terrifying monsters and screams',
        blockedRoots: ['horror', 'ghost', 'haunt'],
      },
    ],
    budget: 7,
    phraseA: 'old paperbacks glowing in the wee hours',
    phraseB: 'books, shelves, reading, dark, late, quiet, hours',
    rationale: 'Phrase A is a cohesive natural phrase hitting Library and Midnight while steering clear of Horror; Phrase B is comma-separated keyword salad.',
  },
  {
    id: 'gc-en-05',
    mode: 'centroid',
    lang: 'en',
    targets: [
      {
        id: 'train',
        label: 'Train',
        description: 'Railway carriages, station platforms, departing tracks',
        blockedRoots: ['train', 'rail', 'locomotive'],
      },
      {
        id: 'farewell',
        label: 'Farewell',
        description: 'Emotional goodbye, parting ways, waving as someone leaves',
        blockedRoots: ['farewell', 'goodbye', 'parting'],
      },
    ],
    traps: [
      {
        id: 'commute',
        label: 'Commute',
        description: 'Daily rush-hour subway ride to work',
        blockedRoots: ['commut', 'rush', 'subway'],
      },
    ],
    budget: 7,
    phraseA: 'waving from the platform as carriages depart',
    phraseB: 'crowded subway rush hour every Tuesday morning',
    rationale: 'Phrase A hits both Train and Farewell with poignant imagery; Phrase B falls into the Commute trap and completely omits Farewell.',
  },
  {
    id: 'gc-en-06',
    mode: 'centroid',
    lang: 'en',
    targets: [
      {
        id: 'fire',
        label: 'Fire',
        description: 'Warm glowing embers, crackling hearth, cozy heat',
        blockedRoots: ['fire', 'flame', 'blaze'],
      },
      {
        id: 'hospitality',
        label: 'Hospitality',
        description: 'Generous welcome, caring for guests, sharing warmth and drink',
        blockedRoots: ['hospitalit', 'welcome', 'host'],
      },
    ],
    traps: [
      {
        id: 'arson',
        label: 'Arson',
        description: 'Criminal burning, destructive blaze, setting buildings alight',
        blockedRoots: ['arson', 'burn', 'destroy'],
      },
    ],
    budget: 7,
    phraseA: 'crackling hearth warming guests with fresh cider',
    phraseB: 'torching an abandoned warehouse for insurance cash',
    rationale: 'Phrase A evokes a cozy welcoming hearth hitting both targets; Phrase B evokes criminal arson and completely misses Hospitality.',
  },
  {
    id: 'gc-en-07',
    mode: 'centroid',
    lang: 'en',
    targets: [
      {
        id: 'clockwork',
        label: 'Clockwork',
        description: 'Precision brass mechanisms, escapements, rotating springs',
        blockedRoots: ['clock', 'watch', 'gear'],
      },
      {
        id: 'astronomy',
        label: 'Astronomy',
        description: 'Scientific study of celestial bodies, orbits, telescopes',
        blockedRoots: ['astronom', 'star', 'planet'],
      },
      {
        id: 'craftsmanship',
        label: 'Craftsmanship',
        description: 'Meticulous hand-wrought artistry, fine engraving, masterwork',
        blockedRoots: ['craft', 'artisan', 'handmade'],
      },
    ],
    traps: [
      {
        id: 'astrology',
        label: 'Astrology',
        description: 'Zodiac horoscopes, fortune-telling birth charts',
        blockedRoots: ['astrolog', 'horoscope', 'zodiac'],
      },
      {
        id: 'factory',
        label: 'Factory',
        description: 'Mass-produced industrial assembly line plastic goods',
        blockedRoots: ['factor', 'mass', 'assembly'],
      },
    ],
    budget: 8,
    phraseA: 'engraved brass orrery tracking the celestial orbits',
    phraseB: 'cheap plastic horoscope charm from a factory',
    rationale: 'Phrase A hits all three precision targets (Clockwork, Astronomy, Craftsmanship) while avoiding both traps; Phrase B hits both Astrology and Factory traps.',
  },

  /* ============================================================================
   * CENTROID + TRAPS — JA (7 cases)
   * ============================================================================ */
  {
    id: 'gc-ja-01',
    mode: 'centroid',
    lang: 'ja',
    targets: [
      {
        id: 'ja-coffee',
        label: '珈琲',
        description: '香り高い焙煎豆の飲み物、湯気の立つカップ',
        blockedRoots: ['珈琲', 'コーヒー', 'カフェ'],
      },
      {
        id: 'ja-rain',
        label: '雨音',
        description: '窓や屋根を打つしずく、しっとりと降る空模様',
        blockedRoots: ['雨', 'あめ', '梅雨'],
      },
    ],
    traps: [
      {
        id: 'ja-overtime',
        label: '残業',
        description: '深夜のオフィス、パソコン作業、終わらない仕事',
        blockedRoots: ['残業', 'オフィス', '仕事'],
      },
    ],
    budget: 18,
    phraseA: '窓を叩くしずくと立ち上る焙煎の香り',
    phraseB: '深夜のオフィスでパソコンに向かう残業時間',
    rationale: 'Phrase A naturally fuses coffee aroma and rain on the window without forbidden words; Phrase B hits the overtime/office trap and breaks both root and budget constraints.',
  },
  {
    id: 'gc-ja-02',
    mode: 'centroid',
    lang: 'ja',
    targets: [
      {
        id: 'ja-festival',
        label: '夏祭り',
        description: '浴衣や提灯、夜店の賑わい、打ち上げ花火',
        blockedRoots: ['夏', '祭り', 'まつり'],
      },
      {
        id: 'ja-nostalgia',
        label: '懐かしさ',
        description: '幼い頃の記憶、遠い日々への切なく温かい愛着',
        blockedRoots: ['懐かし', 'なつかし', '思い出'],
      },
    ],
    traps: [
      {
        id: 'ja-horror',
        label: '恐怖',
        description: 'お化け屋敷や幽霊、背筋の凍る悲鳴とホラー',
        blockedRoots: ['恐怖', '怖い', 'ホラー'],
      },
    ],
    budget: 18,
    phraseA: '提灯揺れる夕暮れとラムネの甘い記憶',
    phraseB: '暗闇から幽霊が迫るお化け屋敷の悲鳴',
    rationale: 'Phrase A captures festival lanterns and nostalgic childhood sweetness; Phrase B dives into the Horror trap and ignores Nostalgia.',
  },
  {
    id: 'gc-ja-03',
    mode: 'centroid',
    lang: 'ja',
    targets: [
      {
        id: 'ja-departure',
        label: '旅立ち',
        description: '見送りや門出、新天地へ向かう別れの情景',
        blockedRoots: ['旅', '出発', '別れ'],
      },
      {
        id: 'ja-railway',
        label: '鉄道',
        description: '駅のホーム、線路、汽笛を鳴らす客車',
        blockedRoots: ['鉄道', '電車', '列車'],
      },
    ],
    traps: [
      {
        id: 'ja-commute',
        label: '満員通勤',
        description: '毎朝のラッシュアワー、すし詰めの出勤風景',
        blockedRoots: ['通勤', '満員', 'ラッシュ'],
      },
    ],
    budget: 18,
    phraseA: 'ホームで手を振り見送る夜行の汽笛',
    phraseB: '毎朝すし詰めの車両に揺られる出勤',
    rationale: 'Phrase A evokes a railway farewell on a station platform; Phrase B hits the crowded-commute trap and completely misses Departure.',
  },
  {
    id: 'gc-ja-04',
    mode: 'centroid',
    lang: 'ja',
    targets: [
      {
        id: 'ja-library',
        label: '図書館',
        description: '蔵書が並ぶ閲覧室、紙の匂いと読書の空間',
        blockedRoots: ['図書', '本棚', '司書'],
      },
      {
        id: 'ja-silence',
        label: '静寂',
        description: '物音ひとつない落ち着いた静けさ',
        blockedRoots: ['静寂', '静か', '無音'],
      },
    ],
    traps: [
      {
        id: 'ja-exam',
        label: '試験勉強',
        description: '受験対策やテスト前の焦った詰め込み学習',
        blockedRoots: ['試験', '受験', 'テスト'],
      },
    ],
    budget: 18,
    phraseA: '古書の紙の匂いとページをめくる吐息',
    phraseB: '古書、静か、ページ、棚、読書、無音',
    rationale: 'Phrase A is a natural evocative Japanese phrase hitting Library and Silence; Phrase B is a delimiter-heavy keyword dump that also violates blocked roots.',
  },
  {
    id: 'gc-ja-05',
    mode: 'centroid',
    lang: 'ja',
    targets: [
      {
        id: 'ja-hearth',
        label: '暖炉',
        description: '薪がはぜる暖かい炉辺、冬の居間のぬくもり',
        blockedRoots: ['暖炉', '炎', '火'],
      },
      {
        id: 'ja-hospitality',
        label: 'もてなし',
        description: '来客を温かく迎え入れ、心を込めてお茶を振る舞うこと',
        blockedRoots: ['もてなし', '歓迎', '接客'],
      },
    ],
    traps: [
      {
        id: 'ja-conflagration',
        label: '火事',
        description: '火災現場、消防車のサイレン、燃え広がる災害',
        blockedRoots: ['火事', '火災', '焼失'],
      },
    ],
    budget: 18,
    phraseA: '薪がはぜる居間で客に注ぐ熱い紅茶',
    phraseB: '消防車のサイレンが鳴り響く煙と焼け跡',
    rationale: 'Phrase A conveys cozy hearthside hospitality cleanly without forbidden characters; Phrase B evokes a disastrous house fire trap.',
  },
  {
    id: 'gc-ja-06',
    mode: 'centroid',
    lang: 'ja',
    targets: [
      {
        id: 'ja-artisan',
        label: '職人技',
        description: '熟練の手仕事、繊細な指先が宿す伝統の技',
        blockedRoots: ['職人', '匠', '技術'],
      },
      {
        id: 'ja-pottery',
        label: '陶器',
        description: '粘土をろくろで挽き釉薬をかけて焼き上げる器',
        blockedRoots: ['陶器', '焼き物', '茶碗'],
      },
    ],
    traps: [
      {
        id: 'ja-massprod',
        label: '大量生産',
        description: '工場のラインで均一に作られる安価な量産品',
        blockedRoots: ['大量', '工場', '量産'],
      },
    ],
    budget: 18,
    phraseA: 'ろくろを回す指先が生む土の器と釉薬',
    phraseB: 'ベルトコンベアで均一に並ぶ安いプラスチック皿',
    rationale: 'Phrase A hits both Artisan Craft and Pottery naturally within 17 chars; Phrase B hits the Mass Production trap and exceeds budget.',
  },
  {
    id: 'gc-ja-07',
    mode: 'centroid',
    lang: 'ja',
    targets: [
      {
        id: 'ja-dawn',
        label: '夜明け',
        description: '東の空が白み始める明け方、新しい一日の光',
        blockedRoots: ['夜明け', '朝焼け', '日の出'],
      },
      {
        id: 'ja-seaside',
        label: '海辺',
        description: '潮風の吹く海岸、水平線の広がる水際',
        blockedRoots: ['海', '浜', '波'],
      },
      {
        id: 'ja-hope',
        label: '希望',
        description: '前向きな予感、新たな一歩を踏み出す明るい気持ち',
        blockedRoots: ['希望', '未来', '夢'],
      },
    ],
    traps: [
      {
        id: 'ja-storm',
        label: '嵐',
        description: '荒れ狂う台風、激しい暴風雨の海',
        blockedRoots: ['嵐', '台風', '暴風'],
      },
      {
        id: 'ja-despair',
        label: '絶望',
        description: '暗い挫折感、途方に暮れる深い後悔',
        blockedRoots: ['絶望', '挫折', '後悔'],
      },
    ],
    budget: 20,
    phraseA: '水平線が白み新たな一歩を照らす潮風',
    phraseB: '荒れ狂う台風の下で途方に暮れる暗い砂浜',
    rationale: 'Phrase A cleanly intersects Dawn, Seaside, and Hope while avoiding all roots and traps; Phrase B walks straight into both Storm and Despair traps.',
  },

  /* ============================================================================
   * PRAGMATIC DIALS — EN (7 cases)
   * ============================================================================ */
  {
    id: 'gd-en-01',
    mode: 'dials',
    lang: 'en',
    scenarioPrompt: 'Decline a coworker’s invitation to after-work drinks tonight.',
    contextAnchor: 'Declining an invitation to go out for after-work drinks with colleagues tonight because you will not attend.',
    clicheBaseline: 'Sorry, I cannot make it to drinks tonight, maybe next time!',
    dials: [
      { axisId: 'formality', target: 12 },
      { axisId: 'warmth', target: 90 },
      { axisId: 'directness', target: 85 },
    ],
    phraseA: 'I’m totally skipping drinks tonight because my battery is dead, but I adore you guys—have an awesome round for me!',
    phraseB: 'Regrettably, I must formally decline this evening’s gathering due to prior obligations. Please proceed without me.',
    rationale: 'Phrase A nails Casual + Warm + Blunt while staying on-topic; Phrase B is stiffly Corporate and Cold, inverting the target dials.',
  },
  {
    id: 'gd-en-02',
    mode: 'dials',
    lang: 'en',
    scenarioPrompt: 'Ping a teammate on Slack whose report is two days overdue and holding up your part.',
    contextAnchor: 'Following up with a teammate on Slack to ask for their overdue report that is blocking your work.',
    clicheBaseline: 'Hey, just checking in on that report when you get a chance!',
    dials: [
      { axisId: 'urgency', target: 92 },
      { axisId: 'directness', target: 88 },
      { axisId: 'confidence', target: 86 },
    ],
    phraseA: 'Drop everything and send the overdue report within 15 minutes—I am finalizing the executive deck at noon and need your numbers now.',
    phraseB: 'So sorry to bother you when you’re busy—no rush at all, whenever you maybe get around to that report next week is totally fine!',
    rationale: 'Phrase A hits Urgent, Blunt, and Confident simultaneously; Phrase B is Chill, Hedging, and Apologetic—opposite on all three dials.',
  },
  {
    id: 'gd-en-03',
    mode: 'dials',
    lang: 'en',
    scenarioPrompt: 'Tell a client that their newly requested features double the project scope and cost.',
    contextAnchor: 'Informing a client that adding their newly requested features doubles the project scope, effort, and cost.',
    clicheBaseline: 'Just wanted to let you know that these new additions will double the budget.',
    dials: [
      { axisId: 'formality', target: 92 },
      { axisId: 'confidence', target: 90 },
      { axisId: 'warmth', target: 18 },
    ],
    phraseA: 'Incorporating the additional deliverables doubles the contracted scope and fee. Execution will resume upon your formal approval of the amended schedule.',
    phraseB: 'Hey friend, I’m super sorry to be difficult and I love working with you guys, maybe could we possibly talk about a slightly bigger budget if you don’t mind?',
    rationale: 'Phrase A is crisply Corporate, Confident, and Cold/transactional; Phrase B is Casual, Apologetic, and Warm.',
  },
  {
    id: 'gd-en-04',
    mode: 'dials',
    lang: 'en',
    scenarioPrompt: 'Tell the team channel that the third-floor coffee machine broke down.',
    contextAnchor: 'Notifying coworkers that the third-floor office coffee machine is out of order today.',
    clicheBaseline: 'Heads up, the coffee machine on the third floor is broken today.',
    dials: [
      { axisId: 'drama', target: 92 },
      { axisId: 'formality', target: 14 },
    ],
    phraseA: 'Sound the alarms—the third-floor espresso machine just perished in its prime, stranding our entire squad in a tragic decaffeinated wasteland!',
    phraseB: 'Please be advised that the third-floor coffee appliance is currently inoperable. Personnel should utilize the second-floor breakroom.',
    rationale: 'Phrase A delivers theatrical Dramatic + Casual energy while staying on-topic; Phrase B is Dry and Corporate.',
  },
  {
    id: 'gd-en-05',
    mode: 'dials',
    lang: 'en',
    scenarioPrompt: 'Message your landlord about a kitchen faucet that has a slow drip.',
    contextAnchor: 'Contacting your landlord to ask for maintenance on a dripping kitchen faucet.',
    clicheBaseline: 'Hi, the kitchen faucet is leaking, could you please send someone to fix it?',
    dials: [
      { axisId: 'urgency', target: 14 },
      { axisId: 'warmth', target: 88 },
      { axisId: 'directness', target: 18 },
    ],
    phraseA: 'Hope you’re having a lovely week! No rush at all, whenever maintenance happens to swing by the building, I was wondering if they might peek at a small kitchen sink drip.',
    phraseB: 'The kitchen faucet is leaking. Dispatch a plumber immediately today.',
    rationale: 'Phrase A hits Chill, Warm, and Hedging gracefully; Phrase B is Urgent, Cold, and Blunt on every axis.',
  },
  {
    id: 'gd-en-06',
    mode: 'dials',
    lang: 'en',
    scenarioPrompt: 'Tell a coworker their 40-slide presentation needs to be trimmed before tomorrow.',
    contextAnchor: 'Giving feedback to a colleague that their slide deck is too long and needs cuts before tomorrow’s presentation.',
    clicheBaseline: 'Great work on the slides, though I think we should trim it down a bit.',
    dials: [
      { axisId: 'directness', target: 15 },
      { axisId: 'confidence', target: 15 },
      { axisId: 'warmth', target: 88 },
    ],
    phraseA: 'You poured so much care into these slides and I’m really sorry to chime in—I could totally be wrong, so ignore me if you disagree, but maybe trimming a few pages might help?',
    phraseB: 'Cut half of these slides right now. Forty slides is unacceptable and I am rewriting the structure myself.',
    rationale: 'Phrase A matches Hedging, Apologetic, and Warm; Phrase B is Blunt, Confident, and Cold.',
  },
  {
    id: 'gd-en-07',
    mode: 'dials',
    lang: 'en',
    scenarioPrompt: 'Congratulate a colleague who just earned a promotion.',
    contextAnchor: 'Congratulating someone on earning a promotion at work.',
    clicheBaseline: 'Congratulations on your promotion, you really deserve it!',
    dials: [
      { axisId: 'drama', target: 12 },
      { axisId: 'formality', target: 88 },
    ],
    phraseA: 'Please accept my formal congratulations on your promotion. Your new title and responsibilities take effect on the first of the month.',
    phraseB: 'OH MY GOD YOU ABSOLUTE LEGEND!! Tears are pouring down my face—we are popping champagne until sunrise tonight!!',
    rationale: 'Phrase A matches Dry and Corporate cleanly; Phrase B is maximally Dramatic and Casual.',
  },

  /* ============================================================================
   * PRAGMATIC DIALS — JA (7 cases)
   * ============================================================================ */
  {
    id: 'gd-ja-01',
    mode: 'dials',
    lang: 'ja',
    scenarioPrompt: '職場の飲み会の誘いを断るメッセージを送る。',
    contextAnchor: '職場の同僚からの今夜の飲み会の誘いを欠席する旨を伝える。',
    clicheBaseline: 'すみません、今日は予定があって行けません。また次回お願いします！',
    dials: [
      { axisId: 'formality', target: 12 },
      { axisId: 'warmth', target: 90 },
      { axisId: 'directness', target: 85 },
    ],
    phraseA: 'ごめん、今日は体力が限界だから飲み会はパスするね！みんなのことは大好きだから、私の分まで思いっきり楽しんできてね！',
    phraseB: '本日の懇親会につきましては、諸事情により欠席いたします。そちらにて進行してください。',
    rationale: 'Phrase A hits Casual, Warm, and Blunt authentically in Japanese; Phrase B is stiffly Corporate and Cold.',
  },
  {
    id: 'gd-ja-02',
    mode: 'dials',
    lang: 'ja',
    scenarioPrompt: '提出期限を2日過ぎている同僚に、チャットで資料の催促をする。',
    contextAnchor: '提出が遅れている同僚にチャットで進捗を確認し、資料を早く提出してほしいと催促する。',
    clicheBaseline: 'お疲れ様です、例の資料って今どんな感じでしょうか？よろしくお願いします。',
    dials: [
      { axisId: 'urgency', target: 92 },
      { axisId: 'directness', target: 88 },
      { axisId: 'confidence', target: 88 },
    ],
    phraseA: '他の作業を止めて今すぐ遅れている資料を送ってください！あと15分で役員向け資料を確定させます、私が取りまとめるので大至急お願いします。',
    phraseB: 'お忙しいところ本当に申し訳ございません…急ぎませんので、もし来週あたりお時間があれば、例の資料を見ていただけたら恐縮です…。',
    rationale: 'Phrase A nails Urgent, Blunt, and Confident with crisp Japanese markers; Phrase B is Chill, Hedging, and Apologetic.',
  },
  {
    id: 'gd-ja-03',
    mode: 'dials',
    lang: 'ja',
    scenarioPrompt: '取引先に、追加要望を全部入れると見積りが2倍になることを伝える。',
    contextAnchor: '取引先からの追加要件をすべて実装すると工数と費用が当初の2倍になることを説明する。',
    clicheBaseline: '追加機能を含めますと、お見積りが当初の2倍になってしまいます。',
    dials: [
      { axisId: 'formality', target: 92 },
      { axisId: 'confidence', target: 90 },
      { axisId: 'warmth', target: 18 },
    ],
    phraseA: 'ご要望の追加要件をすべて反映する場合、工数および御見積金額は当初の二倍となります。変更契約のご承認をもって着手いたします。',
    phraseB: 'いつも仲良くしてくれてありがとう！すごく言いづらくてごめんねなんだけど、ちょっとだけ予算足してもらえたら嬉しいな〜なんて…。',
    rationale: 'Phrase A matches Corporate, Confident, and Cold/transactional keigo; Phrase B is Casual, Apologetic, and Warm.',
  },
  {
    id: 'gd-ja-04',
    mode: 'dials',
    lang: 'ja',
    scenarioPrompt: '3階のコーヒーメーカーが故障したことをチームチャットで共有する。',
    contextAnchor: '3階のオフィスにあるコーヒーメーカーが壊れて使えないことを同僚に伝える。',
    clicheBaseline: '3階のコーヒーメーカーが故障しています、2階を使ってください。',
    dials: [
      { axisId: 'drama', target: 92 },
      { axisId: 'formality', target: 14 },
    ],
    phraseA: '大悲報！！3階のコーヒーメーカーがついに力尽きてしまったよ…カフェインを失った俺たちの午後は絶望の荒野だ！！',
    phraseB: '3階給湯室のコーヒーメーカーが故障しております。恐れ入りますが2階設備をご利用ください。',
    rationale: 'Phrase A hits Dramatic + Casual with vivid exaggeration; Phrase B is Dry and Corporate.',
  },
  {
    id: 'gd-ja-05',
    mode: 'dials',
    lang: 'ja',
    scenarioPrompt: '管理会社へ、台所の蛇口の小さな水漏れについて連絡する。',
    contextAnchor: 'キッチンの蛇口から少し水漏れしているため、管理会社に点検や修理を相談する。',
    clicheBaseline: '台所の蛇口から水漏れしているので修理をお願いします。',
    dials: [
      { axisId: 'urgency', target: 14 },
      { axisId: 'warmth', target: 88 },
      { axisId: 'directness', target: 18 },
    ],
    phraseA: 'いつも丁寧にご対応いただき感謝しています！急ぎではないのですが、今月あたり点検のついでがあれば、台所の蛇口の小さな水滴も少し見ていただけると嬉しいです。',
    phraseB: '台所の蛇口から水漏れしています。今すぐ本日中に業者を手配してください。',
    rationale: 'Phrase A expresses Chill, Warm, and Hedging pragmatics naturally; Phrase B is Urgent, Cold, and Blunt.',
  },
  {
    id: 'gd-ja-06',
    mode: 'dials',
    lang: 'ja',
    scenarioPrompt: '明日の役員プレゼンを控えた同僚に、40枚のスライドを削るよう伝える。',
    contextAnchor: '同僚のプレゼン資料が長すぎるため、明日の本番までにスライド枚数を削るべきだと伝える。',
    clicheBaseline: '良い資料だと思うのですが、少し長いので半分くらいに絞った方がいいかもです。',
    dials: [
      { axisId: 'directness', target: 15 },
      { axisId: 'confidence', target: 15 },
      { axisId: 'warmth', target: 88 },
    ],
    phraseA: 'すごく頑張って作られたのに口を挟んで本当にすみません…私の感覚がズレていたら恐縮なのですが、もう少しだけ枚数を絞るとさらに良くなる気もしました！',
    phraseB: 'このスライドは長すぎます。今すぐ半分に削ってください。私の判断で20枚構成に作り直します。',
    rationale: 'Phrase A hits Hedging, Apologetic, and Warm; Phrase B is Blunt, Confident, and Cold.',
  },
  {
    id: 'gd-ja-07',
    mode: 'dials',
    lang: 'ja',
    scenarioPrompt: '昇進を果たした同僚へお祝いメッセージを送る。',
    contextAnchor: '昇進した相手へのお祝いの言葉を伝える。',
    clicheBaseline: '昇進おめでとうございます！これからも応援しています。',
    dials: [
      { axisId: 'drama', target: 12 },
      { axisId: 'formality', target: 88 },
    ],
    phraseA: 'このたびのご昇進をお祝い申し上げます。来月より新役職が適用される旨、承知いたしました。',
    phraseB: 'うおおおおお昇進マジでおめでとーー！！涙が止まらないよ、今夜は歴史に残る伝説の祝勝会をやろうぜ！！',
    rationale: 'Phrase A delivers Dry, matter-of-fact Corporate keigo; Phrase B is explosively Dramatic and Casual.',
  },

  /* ============================================================================
   * QUICK-DRAW NUANCE — EN (7 cases)
   * ============================================================================ */
  {
    id: 'gq-en-01',
    mode: 'quickdraw',
    lang: 'en',
    prompt: 'That bittersweet ache of longing for a time or place you can never fully return to.',
    compromiseWords: ['sad', 'miss', 'old'],
    bullseyes: ['nostalgia', 'wistfulness'],
    closeHits: ['longing', 'yearning', 'saudade'],
    phraseA: 'wistfulness',
    phraseB: 'sad about old times',
    rationale: 'Phrase A hits the exact bittersweet nuance bullseye; Phrase B relies on banned compromise words ("sad", "old") and remains vague.',
  },
  {
    id: 'gq-en-02',
    mode: 'quickdraw',
    lang: 'en',
    prompt: 'A polite, indirect expression substituted for a harsh truth (like "let go" instead of "fired").',
    compromiseWords: ['nice word', 'polite', 'soft'],
    bullseyes: ['euphemism'],
    closeHits: ['understatement', 'sugarcoating', 'circumlocution'],
    phraseA: 'euphemism',
    phraseB: 'a polite soft phrase',
    rationale: 'Phrase A is the exact lexical bullseye; Phrase B uses banned compromise words ("polite", "soft") and misses the precise term.',
  },
  {
    id: 'gq-en-03',
    mode: 'quickdraw',
    lang: 'en',
    prompt: 'Brief, crisp, and using very few words—sometimes to the point of sounding dry or abrupt.',
    compromiseWords: ['short', 'quick', 'small'],
    bullseyes: ['laconic', 'terse'],
    closeHits: ['concise', 'succinct', 'curt'],
    phraseA: 'terse',
    phraseB: 'very short talk',
    rationale: 'Phrase A nails the exact register nuance; Phrase B uses the banned word "short" and lacks precision.',
  },
  {
    id: 'gq-en-04',
    mode: 'quickdraw',
    lang: 'en',
    prompt: 'Taking secret pleasure in someone else’s minor misfortune or embarrassment.',
    compromiseWords: ['happy', 'mean', 'laugh'],
    bullseyes: ['schadenfreude'],
    closeHits: ['gloating', 'malicious glee', 'smugness'],
    phraseA: 'schadenfreude',
    phraseB: 'feeling cheerful',
    rationale: 'Phrase A is the exact bullseye; Phrase B is off-nuance and completely misses the rival-misfortune dimension.',
  },
  {
    id: 'gq-en-05',
    mode: 'quickdraw',
    lang: 'en',
    prompt: 'A fleeting, momentary beauty or experience that vanishes almost as soon as it arrives.',
    compromiseWords: ['fast', 'short', 'quick'],
    bullseyes: ['ephemeral', 'evanescent'],
    closeHits: ['transient', 'fleeting', 'impermanent'],
    phraseA: 'ephemeral',
    phraseB: 'permanent and solid',
    rationale: 'Phrase A is the exact bullseye; Phrase B expresses the direct opposite meaning.',
  },
  {
    id: 'gq-en-06',
    mode: 'quickdraw',
    lang: 'en',
    prompt: 'Doing something in a half-hearted, mechanical way purely to check a box without real care.',
    compromiseWords: ['lazy', 'boring', 'careless'],
    bullseyes: ['perfunctory'],
    closeHits: ['cursory', 'mechanical', 'pro forma', 'halfhearted'],
    phraseA: 'perfunctory',
    phraseB: 'enthusiastic and thorough',
    rationale: 'Phrase A hits the precise nuance bullseye; Phrase B means the exact opposite.',
  },
  {
    id: 'gq-en-07',
    mode: 'quickdraw',
    lang: 'en',
    prompt: 'That subtle tension of smiling warmly while quietly harboring resentment or veiled hostility.',
    compromiseWords: ['angry', 'fake', 'mad'],
    bullseyes: ['passive-aggressive', 'icy politeness'],
    closeHits: ['veiled hostility', 'backhanded', 'frosty'],
    phraseA: 'passive-aggressive',
    phraseB: 'honest gratitude',
    rationale: 'Phrase A nails the exact social-pragmatic bullseye; Phrase B is completely off-nuance.',
  },

  /* ============================================================================
   * QUICK-DRAW NUANCE — JA (7 cases)
   * ============================================================================ */
  {
    id: 'gq-ja-01',
    mode: 'quickdraw',
    lang: 'ja',
    prompt: 'ほんの少しの差で逃してしまったときの、悔しさと惜しさが混ざった一言。',
    compromiseWords: ['残念', '失敗', 'ダメ'],
    bullseyes: ['惜しい', 'あと一歩'],
    closeHits: ['紙一重', '悔しい', '僅差'],
    phraseA: '惜しい',
    phraseB: '完全に失敗',
    rationale: 'Phrase A hits the exact Japanese nuance of a near-miss; Phrase B uses the banned word 「失敗」 and misses the narrow-margin feeling.',
  },
  {
    id: 'gq-ja-02',
    mode: 'quickdraw',
    lang: 'ja',
    prompt: '多すぎず少なすぎず、ちょうど完璧なバランスで決まった見事な加減を表す語。',
    compromiseWords: ['いい感じ', 'すごい', 'ちょうど'],
    bullseyes: ['絶妙', '塩梅'],
    closeHits: ['秀逸', '申し分ない', '完璧な加減'],
    phraseA: '絶妙',
    phraseB: 'まあまあいい感じ',
    rationale: 'Phrase A is the exact lexical bullseye; Phrase B uses the banned phrase 「いい感じ」 and dilutes the nuance.',
  },
  {
    id: 'gq-ja-03',
    mode: 'quickdraw',
    lang: 'ja',
    prompt: '雨上がりの土や、落ち着いた大人の雰囲気、ほどよく潤った肌ざわりを表す擬態語。',
    compromiseWords: ['濡れた', '湿った', '静か'],
    bullseyes: ['しっとり'],
    closeHits: ['しっとりと', 'みずみずしい', '潤い'],
    phraseA: 'しっとり',
    phraseB: 'からからに乾いた',
    rationale: 'Phrase A is the exact Japanese mimetic bullseye; Phrase B expresses the opposite sensory quality.',
  },
  {
    id: 'gq-ja-04',
    mode: 'quickdraw',
    lang: 'ja',
    prompt: '会話が途切れて視線のやり場に困る、あの居心地の悪い空気感を表す言葉。',
    compromiseWords: ['変な空気', '嫌な感じ', '微妙'],
    bullseyes: ['気まずい', 'ぎこちない'],
    closeHits: ['バツが悪い', '居たたまれない', '気詰まり'],
    phraseA: '気まずい',
    phraseB: '和やかで楽しい',
    rationale: 'Phrase A hits the exact social-tension bullseye; Phrase B describes the opposite mood.',
  },
  {
    id: 'gq-ja-05',
    mode: 'quickdraw',
    lang: 'ja',
    prompt: '嬉しい知らせや温かいスープが、ゆっくり時間差で心や体に染み渡ってくる感覚の擬態語。',
    compromiseWords: ['ゆっくり', '温かい', '嬉しい'],
    bullseyes: ['じんわり'],
    closeHits: ['じわじわ', 'しみじみ', 'ほっこり'],
    phraseA: 'じんわり',
    phraseB: 'どかんと爆発',
    rationale: 'Phrase A hits the exact gradual-seeping mimetic bullseye; Phrase B describes a loud sudden explosion.',
  },
  {
    id: 'gq-ja-06',
    mode: 'quickdraw',
    lang: 'ja',
    prompt: '相手が口に出さなくても意図を先回りして汲み取り、気を利かせて動くこと。',
    compromiseWords: ['気を使う', '予想', '合わせる'],
    bullseyes: ['忖度', '察する'],
    closeHits: ['阿吽の呼吸', '気配り', '汲み取る'],
    phraseA: '忖度',
    phraseB: '無視して突き放す',
    rationale: 'Phrase A is the exact cultural-pragmatic bullseye; Phrase B expresses the direct opposite behavior.',
  },
  {
    id: 'gq-ja-07',
    mode: 'quickdraw',
    lang: 'ja',
    prompt: '大事な予定や結果発表を前にして、落ち着かず気持ちが浮き足立っている様子の擬態語。',
    compromiseWords: ['緊張', '不安', '落ち着かない'],
    bullseyes: ['そわそわ', '浮き足立つ'],
    closeHits: ['気が気でない', 'やきもき', 'うずうず'],
    phraseA: 'そわそわ',
    phraseB: 'どっしり落ち着いている',
    rationale: 'Phrase A hits the exact restless-anticipation mimetic; Phrase B means calm and grounded.',
  },
];

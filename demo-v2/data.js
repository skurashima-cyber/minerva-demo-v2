/**
 * Minerva Demo v2 — 議事録（2026-05-13）反映版 ＋ Record Type 対応
 * 設計方針:
 *  - リードオブジェクト廃止、すべて「商談」で管理
 *  - 1取引先 × ブランド別商談（リード/相談/商談フェーズを内包）
 *  - メールアドレスを識別キー（名寄せ）
 *  - 営業を経ない購入実績は別オブジェクト（purchases）として分離
 *  - 取引先にランク（A〜D）追加
 *  - ★ ブランド ＝ Salesforce Opportunity の Record Type。各RTに独自の Sales Process（フェーズ＋確度）
 */

// ブランド定義
const BRANDS = {
  'Minerva':  { color: '#9050e9', code: 'MIN' },
  'LHALA':    { color: '#0176d3', code: 'LHA' },
  'LEMELLA':  { color: '#ec4899', code: 'LEM' },
  'FLOWNEE':  { color: '#2e844a', code: 'FLO' }
};

/**
 * Record Type 定義
 * Salesforce上の Opportunity.RecordTypeId に相当。
 * 各 Record Type は独自の Sales Process（フェーズリスト＋確度）と
 * 想定ターゲット種別（B2C/B2B-サロン/B2B-代理店）を持つ。
 *
 * stage:    'open' | 'closed'
 * outcome:  'won' | 'lost' | null（open時）
 */
const RECORD_TYPES = {
  'Minerva_Consumer': {
    label: 'Minerva（B2C/サロン）',
    brand: 'Minerva',
    color: '#9050e9',
    targetTypes: ['B2C-個人', 'B2B-サロン'],
    description: 'B2C会員＋サロンキャンペーン経由のB2B仕入を扱う共通フロー',
    salesProcess: [
      { name: '未コンタクト',  stage: 'open',   outcome: null,   probability: 0   },
      { name: '新規会員登録',  stage: 'open',   outcome: null,   probability: 10  },
      { name: 'アプローチ中',  stage: 'open',   outcome: null,   probability: 20  },
      { name: '相談中',        stage: 'open',   outcome: null,   probability: 30  },
      { name: '提案中',        stage: 'open',   outcome: null,   probability: 50  },
      { name: '受注/購入済',   stage: 'closed', outcome: 'won',  probability: 100 },
      { name: 'リピート',      stage: 'closed', outcome: 'won',  probability: 100 },
      { name: 'NG/失注',       stage: 'closed', outcome: 'lost', probability: 0   }
    ]
  },
  'LHALA_Wholesale': {
    label: 'LHALA（B2Bサロン卸）',
    brand: 'LHALA',
    color: '#0176d3',
    targetTypes: ['B2B-サロン', 'B2B-代理店'],
    description: 'HP資料請求 / 帳合変更 / 直導入の卸契約フロー',
    salesProcess: [
      { name: '資料請求',      stage: 'open',   outcome: null,   probability: 10  },
      { name: 'アプローチ中',  stage: 'open',   outcome: null,   probability: 20  },
      { name: '商談実施',      stage: 'open',   outcome: null,   probability: 50  },
      { name: '提案・見積',    stage: 'open',   outcome: null,   probability: 70  },
      { name: '受注（契約）',  stage: 'closed', outcome: 'won',  probability: 100 },
      { name: '導入完了',      stage: 'closed', outcome: 'won',  probability: 100 },
      { name: '失注',          stage: 'closed', outcome: 'lost', probability: 0   }
    ]
  },
  'LEMELLA_Wholesale': {
    label: 'LEMELLA（B2Bサロン卸・説明会あり）',
    brand: 'LEMELLA',
    color: '#ec4899',
    targetTypes: ['B2B-サロン', 'B2B-代理店'],
    description: 'LP資料請求 → 説明会案内 → 説明会参加 → 商談 → 受注 の段階フロー',
    salesProcess: [
      { name: '資料請求',      stage: 'open',   outcome: null,   probability: 10  },
      { name: '説明会案内',    stage: 'open',   outcome: null,   probability: 15  },
      { name: '説明会参加',    stage: 'open',   outcome: null,   probability: 30  },
      { name: '商談実施',      stage: 'open',   outcome: null,   probability: 50  },
      { name: '提案・見積',    stage: 'open',   outcome: null,   probability: 70  },
      { name: '受注（契約）',  stage: 'closed', outcome: 'won',  probability: 100 },
      { name: '導入完了',      stage: 'closed', outcome: 'won',  probability: 100 },
      { name: '失注',          stage: 'closed', outcome: 'lost', probability: 0   }
    ]
  },
  'FLOWNEE_Consumer': {
    label: 'FLOWNEE（B2C会員）',
    brand: 'FLOWNEE',
    color: '#2e844a',
    targetTypes: ['B2C-個人'],
    description: 'セミナー / エルメ会員からの単発購入＋リピート',
    salesProcess: [
      { name: '未コンタクト',  stage: 'open',   outcome: null,   probability: 0   },
      { name: '新規会員登録',  stage: 'open',   outcome: null,   probability: 10  },
      { name: '案内中',        stage: 'open',   outcome: null,   probability: 25  },
      { name: '相談中',        stage: 'open',   outcome: null,   probability: 40  },
      { name: '購入済',        stage: 'closed', outcome: 'won',  probability: 100 },
      { name: 'リピート',      stage: 'closed', outcome: 'won',  probability: 100 },
      { name: 'NG/離脱',       stage: 'closed', outcome: 'lost', probability: 0   }
    ]
  }
};

// ===== 後方互換：全RT統合フェーズ（ホームの集計表/レガシー用途） =====
const PHASES = (function () {
  const seen = new Set();
  const merged = [];
  Object.values(RECORD_TYPES).forEach(rt => {
    rt.salesProcess.forEach(p => {
      if (!seen.has(p.name)) {
        seen.add(p.name);
        merged.push({ ...p, color: rt.color });
      }
    });
  });
  return merged;
})();

function phaseInfo(name) {
  // レガシー：RT問わず最初に見つかったものを返す
  for (const rt of Object.values(RECORD_TYPES)) {
    const p = rt.salesProcess.find(p => p.name === name);
    if (p) return p;
  }
  return { name, stage: 'open', outcome: null, probability: 0 };
}

function rtPhaseInfo(rtId, name) {
  const rt = RECORD_TYPES[rtId];
  if (!rt) return phaseInfo(name);
  return rt.salesProcess.find(p => p.name === name) || phaseInfo(name);
}

function getRecordType(rtId) { return RECORD_TYPES[rtId]; }

function brandToRecordTypeId(brand) {
  const entry = Object.entries(RECORD_TYPES).find(([id, rt]) => rt.brand === brand);
  return entry ? entry[0] : null;
}

// ===== 取引先 / 商談 / 購入実績 / キャンペーン =====
const initialData = {
  accounts: [
    {
      id: 'ACC-001',
      name: '佐藤美容研究所',
      type: 'B2B-サロン',
      rank: 'A',
      email: 'sato@biyou-lab.jp',
      phone: '03-1234-5678',
      ownerName: '佐藤 美穂',
      address: '東京都渋谷区...',
      acquisitionChannel: '韓国展示会',
      acquisitionDate: '2026-03-10',
      memo: '展示会で積極的に質問。導入希望形態：直導入'
    },
    {
      id: 'ACC-002',
      name: '田中 由美',
      type: 'B2C-個人',
      rank: 'B',
      email: 'yumi.tanaka@example.com',
      phone: '090-1111-2222',
      ownerName: '—',
      address: '神奈川県横浜市...',
      acquisitionChannel: 'エルメ新規会員登録',
      acquisitionDate: '2026-04-05',
      memo: '相談室フォームからも問い合わせあり'
    },
    {
      id: 'ACC-003',
      name: '株式会社アイムビー',
      type: 'B2B-代理店',
      rank: 'A',
      email: 'contact@imby.co.jp',
      phone: '03-5555-6666',
      ownerName: '中村 慎一',
      address: '東京都港区...',
      acquisitionChannel: '代理店紹介',
      acquisitionDate: '2025-11-20',
      memo: 'LEMELLA経由で紹介、既存代理店'
    },
    {
      id: 'ACC-004',
      name: 'CITRINE beautysalon',
      type: 'B2B-サロン',
      rank: 'B',
      email: 'citrine@salon.jp',
      phone: '06-9876-5432',
      ownerName: '丹羽 玲紗',
      address: '大阪府大阪市...',
      acquisitionChannel: 'LHALA HP資料請求',
      acquisitionDate: '2026-02-18',
      memo: '帳合変更で本格導入検討中'
    },
    {
      id: 'ACC-005',
      name: 'La・Luana',
      type: 'B2B-サロン',
      rank: 'C',
      email: 'la-luana@salon.jp',
      phone: '052-111-2222',
      ownerName: '勅使瓦 心',
      address: '愛知県名古屋市...',
      acquisitionChannel: 'シルクスキンピール企画',
      acquisitionDate: '2026-04-12',
      memo: 'キャンペーン参加→Instagram投稿済'
    },
    {
      id: 'ACC-006',
      name: '橘 香緒里',
      type: 'B2C-個人',
      rank: 'D',
      email: 'sato@biyou-lab.jp',   // ACC-001と同一メアド → 名寄せ警告デモ用
      phone: '090-3333-4444',
      ownerName: '—',
      address: '東京都目黒区...',
      acquisitionChannel: '無料セミナー',
      acquisitionDate: '2026-04-25',
      memo: '※メールアドレス重複警告（ACC-001と同じ）'
    }
  ],

  // ブランド別商談（recordTypeId = Sales Process を決定）
  opportunities: [
    {
      id: 'OPP-001', accountId: 'ACC-001',
      brand: 'LHALA', recordTypeId: 'LHALA_Wholesale',
      phase: '商談実施', amount: 800000,
      memo: 'サンプル提供済み、来週商談予定',
      createdAt: '2026-03-15', lastActivityAt: '2026-04-15',
      nextActionAt: '2026-05-20T14:00', nextActionNote: '訪問商談'
    },
    {
      id: 'OPP-002', accountId: 'ACC-001',
      brand: 'LEMELLA', recordTypeId: 'LEMELLA_Wholesale',
      phase: '説明会参加', amount: 500000,
      memo: 'LEMELLA説明会参加後フォロー中',
      createdAt: '2026-04-01', lastActivityAt: '2026-04-20',
      nextActionAt: '2026-05-18T11:00', nextActionNote: '説明会フォロー'
    },
    {
      id: 'OPP-003', accountId: 'ACC-001',
      brand: 'Minerva', recordTypeId: 'Minerva_Consumer',
      phase: '新規会員登録', amount: 0,
      memo: 'オーナー本人がエルメ登録',
      createdAt: '2026-04-10', lastActivityAt: '2026-04-10',
      nextActionAt: '2026-05-15T10:00', nextActionNote: '商品案内'
    },
    {
      id: 'OPP-004', accountId: 'ACC-002',
      brand: 'Minerva', recordTypeId: 'Minerva_Consumer',
      phase: '相談中', amount: 0,
      memo: '相談室フォームから「シミ・くすみ」相談',
      createdAt: '2026-04-05', lastActivityAt: '2026-04-22',
      nextActionAt: '2026-05-16T10:00', nextActionNote: '提案メール送付'
    },
    {
      id: 'OPP-005', accountId: 'ACC-003',
      brand: 'LEMELLA', recordTypeId: 'LEMELLA_Wholesale',
      phase: '受注（契約）', amount: 3000000,
      memo: '年間取引、代理店契約済み',
      createdAt: '2025-11-25', lastActivityAt: '2026-04-30',
      nextActionAt: null, nextActionNote: '—'
    },
    {
      id: 'OPP-006', accountId: 'ACC-003',
      brand: 'LHALA', recordTypeId: 'LHALA_Wholesale',
      phase: '提案・見積', amount: 2000000,
      memo: 'LHALA追加導入検討中',
      createdAt: '2026-03-01', lastActivityAt: '2026-04-28',
      nextActionAt: '2026-05-22T15:00', nextActionNote: '見積回答'
    },
    {
      id: 'OPP-007', accountId: 'ACC-004',
      brand: 'LHALA', recordTypeId: 'LHALA_Wholesale',
      phase: '商談実施', amount: 600000,
      memo: '帳合変更について確認中',
      createdAt: '2026-02-20', lastActivityAt: '2026-05-05',
      nextActionAt: '2026-05-19T13:00', nextActionNote: '帳合先確認'
    },
    {
      id: 'OPP-008', accountId: 'ACC-005',
      brand: 'Minerva', recordTypeId: 'Minerva_Consumer',
      phase: 'アプローチ中', amount: 0,
      memo: 'シルクスキンピール投稿確認済み、営業フォロー中',
      createdAt: '2026-04-12', lastActivityAt: '2026-04-28',
      nextActionAt: '2026-05-15T11:00', nextActionNote: '電話フォロー'
    },
    {
      id: 'OPP-009', accountId: 'ACC-006',
      brand: 'FLOWNEE', recordTypeId: 'FLOWNEE_Consumer',
      phase: '新規会員登録', amount: 0,
      memo: 'セミナー受講後の登録',
      createdAt: '2026-04-25', lastActivityAt: '2026-04-25',
      nextActionAt: '2026-05-15T15:00', nextActionNote: '商品案内'
    }
  ],

  // 購入実績（営業を経ない、または商談クローズ後の単発購入）
  purchases: [
    {
      id: 'PUR-001', accountId: 'ACC-002', brand: 'Minerva',
      product: 'シルクスキンピール', amount: 12000,
      channel: 'シークレット購入リンク',
      purchasedAt: '2026-04-22', opportunityId: null
    },
    {
      id: 'PUR-002', accountId: 'ACC-003', brand: 'LEMELLA',
      product: '基本セット 12本', amount: 480000,
      channel: '代理店発注',
      purchasedAt: '2026-04-01', opportunityId: 'OPP-005'
    },
    {
      id: 'PUR-003', accountId: 'ACC-005', brand: 'Minerva',
      product: 'シルクスキンピール（キャンペーン）', amount: 8000,
      channel: 'キャンペーン参加',
      purchasedAt: '2026-04-25', opportunityId: null
    },
    {
      id: 'PUR-004', accountId: 'ACC-002', brand: 'FLOWNEE',
      product: 'スターターキット', amount: 6500,
      channel: 'エルメ会員リンク',
      purchasedAt: '2026-05-02', opportunityId: null
    }
  ],

  campaigns: [
    {
      id: 'CMP-001', name: 'シルクスキンピール企画 2026春',
      type: 'B2Bサロン向け',
      startDate: '2026-04-01', endDate: '2026-05-31',
      memberIds: ['ACC-001', 'ACC-005'],
      memo: 'LINE配信→サンプル発送→Instagram投稿→シークレットリンク'
    },
    {
      id: 'CMP-002', name: '韓国KOREA BEAUTY EXPO 2026',
      type: '展示会',
      startDate: '2026-03-08', endDate: '2026-03-10',
      memberIds: ['ACC-001'],
      memo: '名刺+3問アンケート+IGフォロー、ランクA'
    }
  ],

  activities: []
};

// ===== localStorage =====
function getData() {
  const stored = localStorage.getItem('minerva_demo_v2');
  return stored ? JSON.parse(stored) : JSON.parse(JSON.stringify(initialData));
}
function saveData(data) {
  localStorage.setItem('minerva_demo_v2', JSON.stringify(data));
}
function resetData() {
  localStorage.removeItem('minerva_demo_v2');
}

// ===== ヘルパー =====
function getAccount(id) { return getData().accounts.find(a => a.id === id); }
function getOpportunity(id) { return getData().opportunities.find(o => o.id === id); }
function getOpportunitiesForAccount(accountId) {
  return getData().opportunities.filter(o => o.accountId === accountId);
}
function getPurchasesForAccount(accountId) {
  return getData().purchases.filter(p => p.accountId === accountId);
}
function getActivitiesForAccount(accountId) {
  return getData().activities.filter(a => a.accountId === accountId);
}
function findDuplicatesByEmail(email, excludeId) {
  return getData().accounts.filter(a => a.email === email && a.id !== excludeId);
}

function formatDate(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')} ${String(d.getHours()).padStart(2,'0')}:${String(d.getMinutes()).padStart(2,'0')}`;
}
function formatDateOnly(iso) {
  if (!iso) return '—';
  const d = new Date(iso);
  return `${d.getFullYear()}/${String(d.getMonth()+1).padStart(2,'0')}/${String(d.getDate()).padStart(2,'0')}`;
}
function fmtYen(n) {
  if (!n) return '—';
  return '¥' + n.toLocaleString();
}

function brandBadge(brand) {
  const b = BRANDS[brand] || { color: '#888' };
  return `<span class="brand-badge" style="background:${b.color}">${brand}</span>`;
}

function rankBadge(rank) {
  const colors = { A: '#c23934', B: '#ff9e2c', C: '#0176d3', D: '#888' };
  return `<span class="rank-badge" style="background:${colors[rank] || '#888'}">${rank}</span>`;
}

function typeBadge(type) {
  const colors = { 'B2C-個人': '#9050e9', 'B2B-サロン': '#0176d3', 'B2B-代理店': '#2e844a' };
  return `<span class="type-badge" style="background:${colors[type] || '#888'}">${type}</span>`;
}

function phaseBadge(name) {
  const p = phaseInfo(name);
  // outcome=lost のとき赤、won のとき緑、それ以外（open）は RT色 or 既定青
  let bg;
  if (p.outcome === 'lost') bg = '#c23934';
  else if (p.outcome === 'won') bg = '#2e844a';
  else bg = '#0176d3';
  return `<span class="phase-badge" style="background:${bg}">${name}</span>`;
}

function rtBadge(rtId) {
  const rt = RECORD_TYPES[rtId];
  if (!rt) return `<span class="rt-badge" style="background:#888">${rtId || '—'}</span>`;
  return `<span class="rt-badge" style="background:${rt.color}">RT: ${rt.label}</span>`;
}

function rtBadgeShort(rtId) {
  const rt = RECORD_TYPES[rtId];
  if (!rt) return '';
  return `<span class="rt-badge" style="background:${rt.color}" title="${rt.label}">RT</span>`;
}

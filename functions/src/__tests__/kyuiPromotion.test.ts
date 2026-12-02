/**
 * 級位検定の昇級判定（本番の旧IDルールセット・1字決まり7問への対応）
 */
import {
  evaluateKyuiPromotion,
  resolveKyuiRequirements,
  kyuiExamTimeLimitMs,
  isKyuiExamTimedOut,
  MAX_KYUI_EXAM_QUESTIONS,
  DEFAULT_KYUI_REQUIREMENTS,
} from '../lib/ruleEngine';
import type { Ruleset, KyuiExamEventData, KyuiLevel } from '../types/utaawase';

const exam = (over: Partial<KyuiExamEventData>): KyuiExamEventData => ({
  kimarijiFuda: 1,
  questionCount: 7,
  correctCount: 6,
  totalElapsedMs: 60_000,
  allCards: false,
  passRate: 0,
  passed: false,
  ...over,
});

/** 本番 rulesets/current と同じ旧IDの級位条件 */
const legacyRuleset = {
  kyuiRequirements: [
    { level: 'beginner', label: '初級', kimarijiFuda: null, questionCount: 0, passRate: 0, allCards: false },
    { level: 'jyukkyu', label: '二級', kimarijiFuda: 1, questionCount: 10, passRate: 80, allCards: false },
    { level: 'kyukyu', label: '三級', kimarijiFuda: 2, questionCount: 10, passRate: 80, allCards: false },
    { level: 'hachikyu', label: '四級', kimarijiFuda: 3, questionCount: 10, passRate: 80, allCards: false },
    { level: 'nanakyu', label: '五級', kimarijiFuda: 4, questionCount: 10, passRate: 80, allCards: false },
    { level: 'rokkyu', label: '六級', kimarijiFuda: 5, questionCount: 10, passRate: 80, allCards: false },
  ],
} as unknown as Ruleset;

/** 新IDの級位条件（adminSeedDefaultRuleset と同じ） */
const currentRuleset = {
  kyuiRequirements: [
    { level: 'minarai', label: '見習', kimarijiFuda: null, questionCount: 0, passRate: 0, allCards: false },
    { level: 'shokkyu', label: '初級', kimarijiFuda: 1, questionCount: 10, passRate: 80, allCards: false },
    { level: 'nikyu', label: '二級', kimarijiFuda: 2, questionCount: 10, passRate: 80, allCards: false },
    { level: 'sankyu', label: '三級', kimarijiFuda: 3, questionCount: 10, passRate: 80, allCards: false },
    { level: 'yonkyu', label: '四級', kimarijiFuda: 4, questionCount: 10, passRate: 80, allCards: false },
    { level: 'gokyu', label: '五級', kimarijiFuda: 5, questionCount: 10, passRate: 80, allCards: false },
    { level: 'rokkyu', label: '六級', kimarijiFuda: null, questionCount: 50, passRate: 90, allCards: true },
  ],
} as unknown as Ruleset;

describe.each([
  ['旧IDのルールセット', legacyRuleset],
  ['新IDのルールセット', currentRuleset],
])('初級検定（%s）', (_name, ruleset) => {
  test('1字決まり 7問中6問正解（86%）で 見習 → 初級', () => {
    const r = evaluateKyuiPromotion('minarai', exam({ questionCount: 7, correctCount: 6 }), ruleset);
    expect(r).toEqual({ promoted: true, newLevel: 'shokkyu', danEligible: false });
  });

  test('ちょうど80%（10問中8問）でも合格', () => {
    const r = evaluateKyuiPromotion('minarai', exam({ questionCount: 10, correctCount: 8 }), ruleset);
    expect(r.promoted).toBe(true);
  });

  test('7問中5問（71%）は不合格', () => {
    const r = evaluateKyuiPromotion('minarai', exam({ questionCount: 7, correctCount: 5 }), ruleset);
    expect(r).toEqual({ promoted: false, newLevel: 'minarai', danEligible: false });
  });

  test('対象の札（7枚）より少ない出題は不合格', () => {
    const r = evaluateKyuiPromotion('minarai', exam({ questionCount: 5, correctCount: 5 }), ruleset);
    expect(r.promoted).toBe(false);
  });

  test('違う決まり字の検定では昇級しない', () => {
    const r = evaluateKyuiPromotion('minarai', exam({ kimarijiFuda: 2, questionCount: 42, correctCount: 42 }), ruleset);
    expect(r.promoted).toBe(false);
  });
});

test('旧IDの級位条件は新IDに読み替える（旧 rokkyu は五級）', () => {
  const levels = resolveKyuiRequirements(legacyRuleset).map(r => [r.level, r.kimarijiFuda]);
  expect(levels).toEqual([
    ['minarai', null], ['shokkyu', 1], ['nikyu', 2], ['sankyu', 3], ['yonkyu', 4], ['gokyu', 5],
  ]);
});

test('五級 → 六級（旧ルールセットに条件が無い）は規定の条件（全札・90%）で判定', () => {
  const pass = evaluateKyuiPromotion('gokyu', exam({ kimarijiFuda: null, allCards: true, questionCount: 50, correctCount: 45 }), legacyRuleset);
  expect(pass).toEqual({ promoted: true, newLevel: 'rokkyu', danEligible: true });
  const fail = evaluateKyuiPromotion('gokyu', exam({ kimarijiFuda: null, allCards: true, questionCount: 50, correctCount: 44 }), legacyRuleset);
  expect(fail.promoted).toBe(false);
});

test('2字決まり（42枚）は規定の10問以上で判定', () => {
  const r = evaluateKyuiPromotion('shokkyu', exam({ kimarijiFuda: 2, questionCount: 42, correctCount: 34 }), legacyRuleset);
  expect(r).toEqual({ promoted: true, newLevel: 'nikyu', danEligible: false });
});

test('旧IDで保存された級位（beginner）も見習として扱う', () => {
  const r = evaluateKyuiPromotion('beginner' as KyuiLevel, exam({}), legacyRuleset);
  expect(r.newLevel).toBe('shokkyu');
});

// =============================================================================
// 出題数の上限（全札検定は50首）と制限時間
// =============================================================================

const MINUTE = 60_000;
/** 全札検定（五級 → 六級）: 100首から50首を出題 */
const allCardsExam = (over: Partial<KyuiExamEventData> = {}) =>
  exam({ kimarijiFuda: null, allCards: true, questionCount: MAX_KYUI_EXAM_QUESTIONS, correctCount: 45, ...over });

describe('全札検定（五級 → 六級）は50首で判定できる', () => {
  test('出題数の上限は50問（六級の規定の必要出題数と同じ）', () => {
    expect(MAX_KYUI_EXAM_QUESTIONS).toBe(50);
    const rokkyu = DEFAULT_KYUI_REQUIREMENTS.find(r => r.level === 'rokkyu');
    expect(rokkyu?.questionCount).toBe(MAX_KYUI_EXAM_QUESTIONS);
  });

  test.each([
    ['旧IDのルールセット（六級の条件なし → 規定値）', legacyRuleset],
    ['新IDのルールセット', currentRuleset],
  ])('%s: 50問中45問（90%%）で合格', (_name, ruleset) => {
    expect(evaluateKyuiPromotion('gokyu', allCardsExam(), ruleset))
      .toEqual({ promoted: true, newLevel: 'rokkyu', danEligible: true });
  });

  test('ルールセットが50問より多い出題を求めても、50問で判定する', () => {
    const ruleset = {
      kyuiRequirements: [
        ...currentRuleset.kyuiRequirements.filter(r => r.level !== 'rokkyu'),
        { level: 'rokkyu', label: '六級', kimarijiFuda: null, questionCount: 100, passRate: 90, allCards: true },
      ],
    } as unknown as Ruleset;
    expect(evaluateKyuiPromotion('gokyu', allCardsExam(), ruleset).promoted).toBe(true);
    expect(evaluateKyuiPromotion('gokyu', allCardsExam({ questionCount: 49, correctCount: 49 }), ruleset).promoted).toBe(false);
  });
});

describe('制限時間（1問18秒・分単位に切り上げ・最短10分）', () => {
  test.each([
    [7, 10],   // 1字決まり
    [10, 10],
    [37, 12],  // 3字決まり 666秒 → 12分
    [42, 13],  // 2字決まり 756秒 → 13分
    [50, 15],  // 全札
  ])('%i問 → %i分', (questionCount, minutes) => {
    expect(kyuiExamTimeLimitMs(questionCount)).toBe(minutes * MINUTE);
  });

  test('制限時間ちょうどは時間内、1ミリ秒でも超えたら時間切れ', () => {
    expect(isKyuiExamTimedOut({ questionCount: 50, totalElapsedMs: 15 * MINUTE })).toBe(false);
    expect(isKyuiExamTimedOut({ questionCount: 50, totalElapsedMs: 15 * MINUTE + 1 })).toBe(true);
  });

  test('全札検定: 12分かかっても合格（以前の10分制限では送信できなかった）', () => {
    expect(evaluateKyuiPromotion('gokyu', allCardsExam({ totalElapsedMs: 12 * MINUTE }), currentRuleset).promoted).toBe(true);
  });

  test('全札検定: 15分を超えたら正答率が足りていても不合格', () => {
    const r = evaluateKyuiPromotion('gokyu', allCardsExam({ correctCount: 50, totalElapsedMs: 15 * MINUTE + 1 }), currentRuleset);
    expect(r).toEqual({ promoted: false, newLevel: 'gokyu', danEligible: false });
  });

  test.each([
    ['2字決まり', 'shokkyu', 2, 42, 13],
    ['3字決まり', 'nikyu', 3, 37, 12],
  ] as const)('%s（%s, %i字, %i問）: 制限時間（%i分）内なら合格、超えたら不合格', (_n, level, kimarijiFuda, questionCount, minutes) => {
    const base = { kimarijiFuda, questionCount, correctCount: questionCount };
    expect(evaluateKyuiPromotion(level, exam({ ...base, totalElapsedMs: minutes * MINUTE }), currentRuleset).promoted).toBe(true);
    expect(evaluateKyuiPromotion(level, exam({ ...base, totalElapsedMs: minutes * MINUTE + 1 }), currentRuleset).promoted).toBe(false);
  });
});

/**
 * 102: 級位検定 - Callable Cloud Function
 * 検定結果を受け取り、即時昇級判定を行う
 */
import * as functions from 'firebase-functions';
import { getRuleset } from './services/rulesetService';
import { getUserProgress, updateKyuiLevel } from './services/userProgressService';
import { createKyuiExamEvent } from './services/eventService';
import { evaluateKyuiPromotion, isKyuiExamTimedOut, kyuiExamTimeLimitMs, MAX_KYUI_EXAM_QUESTIONS } from './lib/ruleEngine';
import { KyuiExamEventData } from './types/utaawase';

interface KyuiExamRequest {
  kimarijiFuda: number | null;
  questionCount: number;
  correctCount: number;
  totalElapsedMs: number;
  allCards: boolean;
}

interface KyuiExamResponse {
  passed: boolean;
  promoted: boolean;
  previousLevel: string;
  currentLevel: string;
  danEligible: boolean;
  passRate: number;
  /** 制限時間を超えたため不合格 */
  timedOut: boolean;
  timeLimitMs: number;
}

export const submitKyuiExam = functions
  .region('asia-northeast1')
  .https.onCall(async (data: KyuiExamRequest, context): Promise<KyuiExamResponse> => {
    if (!context.auth) {
      throw new functions.https.HttpsError('unauthenticated', 'ログインが必要です');
    }

    const uid = context.auth.uid;
    const { kimarijiFuda, questionCount, correctCount, totalElapsedMs, allCards } = data;

    if (!Number.isInteger(questionCount) || questionCount < 1) {
      throw new functions.https.HttpsError('invalid-argument', 'questionCountが必要です');
    }
    // 全札検定も50首を出題する（MAX_KYUI_EXAM_QUESTIONS）
    if (questionCount > MAX_KYUI_EXAM_QUESTIONS) {
      throw new functions.https.HttpsError('invalid-argument', `出題数は最大${MAX_KYUI_EXAM_QUESTIONS}問です`);
    }
    if (!Number.isInteger(correctCount) || correctCount < 0 || correctCount > questionCount) {
      throw new functions.https.HttpsError('invalid-argument', 'correctCountが不正です');
    }
    if (typeof totalElapsedMs !== 'number' || !Number.isFinite(totalElapsedMs) || totalElapsedMs < 0) {
      throw new functions.https.HttpsError('invalid-argument', 'totalElapsedMsが不正です');
    }
    // 制限時間（出題数に応じて10〜15分）を超えた検定は不合格として記録する（evaluateKyuiPromotion で判定）
    const timedOut = isKyuiExamTimedOut({ questionCount, totalElapsedMs });

    try {
      // Get ruleset and user progress
      const ruleset = await getRuleset();
      if (!ruleset) {
        throw new functions.https.HttpsError('failed-precondition', 'ルールセットが未設定です');
      }

      const progress = await getUserProgress(uid);
      const previousLevel = progress.kyuiLevel;

      const passRate = questionCount > 0 ? (correctCount / questionCount) * 100 : 0;

      // Build exam data for evaluation
      const examData: KyuiExamEventData = {
        kimarijiFuda,
        questionCount,
        correctCount,
        totalElapsedMs,
        allCards,
        passRate,
        passed: false, // will be determined below
      };

      // Evaluate promotion
      const result = evaluateKyuiPromotion(previousLevel, examData, ruleset);
      examData.passed = result.promoted;

      // Record the exam event
      await createKyuiExamEvent({
        uid,
        kimarijiFuda,
        questionCount,
        correctCount,
        totalElapsedMs,
        allCards,
        passed: result.promoted,
        startedAt: new Date(),
      });

      // Apply promotion if passed
      if (result.promoted) {
        await updateKyuiLevel(uid, result.newLevel, result.danEligible);
      }

      return {
        passed: result.promoted,
        promoted: result.promoted,
        previousLevel,
        currentLevel: result.newLevel,
        danEligible: result.danEligible,
        passRate: Math.round(passRate * 10) / 10,
        timedOut,
        timeLimitMs: kyuiExamTimeLimitMs(questionCount),
      };
    } catch (error) {
      if (error instanceof functions.https.HttpsError) {
        throw error;
      }
      console.error('submitKyuiExam error:', error);
      throw new functions.https.HttpsError('internal', 'エラーが発生しました');
    }
  });

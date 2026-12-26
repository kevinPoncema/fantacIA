import { ConfigService } from '@nestjs/config';
import { randomInt } from 'node:crypto';
import { InvalidRollTokenException } from '../../../src/roleplay/exceptions/dice-roll.exceptions';
import { DiceService } from '../../../src/roleplay/services/dice.service';
import { TEST_CHAT_ID } from '../../fixtures/chats.fixture';
import { TEST_OTHER_USER_ID, TEST_USER_ID } from '../../fixtures/users.fixture';

jest.mock('node:crypto', () => {
  const actual = jest.requireActual<typeof import('node:crypto')>('node:crypto');
  return {
    ...actual,
    randomInt: jest.fn(actual.randomInt),
  };
});

const mockedRandomInt = randomInt as unknown as jest.Mock;

function createDiceService(): DiceService {
  const configService = {
    getOrThrow: jest.fn().mockReturnValue('dice-signing-secret-unit-test-123456'),
  } as unknown as ConfigService;
  return new DiceService(configService);
}

describe('DiceService', () => {
  beforeEach(() => {
    const actualCrypto =
      jest.requireActual<typeof import('node:crypto')>('node:crypto');
    mockedRandomInt.mockReset();
    mockedRandomInt.mockImplementation(actualCrypto.randomInt);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    jest.useRealTimers();
  });

  it('U-DIC-01: applies fair (1), favorable (2 max), and epic (3 max) using crypto.randomInt and never Math.random', () => {
    const mathRandomSpy = jest.spyOn(Math, 'random');
    mockedRandomInt
      .mockReturnValueOnce(9)
      .mockReturnValueOnce(4)
      .mockReturnValueOnce(17)
      .mockReturnValueOnce(3)
      .mockReturnValueOnce(19)
      .mockReturnValueOnce(11);

    const service = createDiceService();

    const fair = service.rollDice({
      chatId: TEST_CHAT_ID,
      userId: TEST_USER_ID,
      sides: 20,
      modifier: 0,
      difficulty: null,
      biasMode: 'fair',
      reason: null,
    });
    expect(fair.diceRoll.rawRolls).toEqual([9]);
    expect(fair.diceRoll.chosenRoll).toBe(9);

    const favorable = service.rollDice({
      chatId: TEST_CHAT_ID,
      userId: TEST_USER_ID,
      sides: 20,
      modifier: 0,
      difficulty: null,
      biasMode: 'favorable',
      reason: null,
    });
    expect(favorable.diceRoll.rawRolls).toEqual([4, 17]);
    expect(favorable.diceRoll.chosenRoll).toBe(17);

    const epic = service.rollDice({
      chatId: TEST_CHAT_ID,
      userId: TEST_USER_ID,
      sides: 20,
      modifier: 0,
      difficulty: null,
      biasMode: 'epic',
      reason: null,
    });
    expect(epic.diceRoll.rawRolls).toEqual([3, 19, 11]);
    expect(epic.diceRoll.chosenRoll).toBe(19);

    expect(mockedRandomInt).toHaveBeenCalledTimes(6);
    expect(mathRandomSpy).not.toHaveBeenCalled();
  });

  it('U-DIC-02: interprets outcomes with explicit difficulty (>= diff success, diff-2 partial_success, diff-3 failure)', () => {
    mockedRandomInt
      .mockReturnValueOnce(14)
      .mockReturnValueOnce(12)
      .mockReturnValueOnce(11);

    const service = createDiceService();

    expect(
      service.rollDice({
        chatId: TEST_CHAT_ID,
        userId: TEST_USER_ID,
        sides: 20,
        modifier: 0,
        difficulty: 14,
        biasMode: 'fair',
        reason: null,
      }).diceRoll.outcome,
    ).toBe('success');

    expect(
      service.rollDice({
        chatId: TEST_CHAT_ID,
        userId: TEST_USER_ID,
        sides: 20,
        modifier: 0,
        difficulty: 14,
        biasMode: 'fair',
        reason: null,
      }).diceRoll.outcome,
    ).toBe('partial_success');

    expect(
      service.rollDice({
        chatId: TEST_CHAT_ID,
        userId: TEST_USER_ID,
        sides: 20,
        modifier: 0,
        difficulty: 14,
        biasMode: 'fair',
        reason: null,
      }).diceRoll.outcome,
    ).toBe('failure');
  });

  it('U-DIC-03: interprets outcomes without difficulty using ratio thresholds (>=0.65, 0.35..0.64, <0.35)', () => {
    mockedRandomInt
      .mockReturnValueOnce(13)
      .mockReturnValueOnce(10)
      .mockReturnValueOnce(6);

    const service = createDiceService();

    expect(
      service.rollDice({
        chatId: TEST_CHAT_ID,
        userId: TEST_USER_ID,
        sides: 20,
        modifier: 0,
        difficulty: null,
        biasMode: 'fair',
        reason: null,
      }).diceRoll.outcome,
    ).toBe('success');

    expect(
      service.rollDice({
        chatId: TEST_CHAT_ID,
        userId: TEST_USER_ID,
        sides: 20,
        modifier: 0,
        difficulty: null,
        biasMode: 'fair',
        reason: null,
      }).diceRoll.outcome,
    ).toBe('partial_success');

    expect(
      service.rollDice({
        chatId: TEST_CHAT_ID,
        userId: TEST_USER_ID,
        sides: 20,
        modifier: 0,
        difficulty: null,
        biasMode: 'fair',
        reason: null,
      }).diceRoll.outcome,
    ).toBe('failure');
  });

  it('U-DIC-04: verifies freshly signed rollToken with HMAC and returns exact diceRoll', () => {
    const service = createDiceService();
    const rolled = service.rollDice({
      chatId: TEST_CHAT_ID,
      userId: TEST_USER_ID,
      sides: 20,
      modifier: 3,
      difficulty: 14,
      biasMode: 'favorable',
      reason: 'Persuadir',
    });

    const verified = service.verifyRollToken(
      rolled.rollToken,
      TEST_CHAT_ID,
      TEST_USER_ID,
    );
    expect(verified).toEqual(rolled.diceRoll);
  });

  it('U-DIC-05: rejects tampered, malformed, or mismatched-length signature rollTokens', () => {
    const service = createDiceService();
    const rolled = service.rollDice({
      chatId: TEST_CHAT_ID,
      userId: TEST_USER_ID,
      sides: 20,
      modifier: 0,
      difficulty: null,
      biasMode: 'fair',
      reason: null,
    });

    const [payloadPart, signaturePart] = rolled.rollToken.split('.');
    const alteredChar = signaturePart[0] === 'A' ? 'B' : 'A';
    const tamperedSignature = `${alteredChar}${signaturePart.slice(1)}`;

    expect(() =>
      service.verifyRollToken(
        `${payloadPart}.${tamperedSignature}`,
        TEST_CHAT_ID,
        TEST_USER_ID,
      ),
    ).toThrow(InvalidRollTokenException);

    expect(() =>
      service.verifyRollToken('abc.def', TEST_CHAT_ID, TEST_USER_ID),
    ).toThrow(InvalidRollTokenException);

    expect(() =>
      service.verifyRollToken('only-one-segment', TEST_CHAT_ID, TEST_USER_ID),
    ).toThrow(InvalidRollTokenException);
  });

  it('U-DIC-06: rejects expired rollTokens after 5 minutes TTL', () => {
    jest.useFakeTimers();
    jest.setSystemTime(new Date('2026-12-26T20:00:00.000Z'));

    const service = createDiceService();
    const rolled = service.rollDice({
      chatId: TEST_CHAT_ID,
      userId: TEST_USER_ID,
      sides: 20,
      modifier: 0,
      difficulty: null,
      biasMode: 'fair',
      reason: null,
    });

    jest.advanceTimersByTime(5 * 60 * 1_000 + 1);

    expect(() =>
      service.verifyRollToken(rolled.rollToken, TEST_CHAT_ID, TEST_USER_ID),
    ).toThrow(InvalidRollTokenException);
  });

  it('U-DIC-07: rejects rollTokens bound to a different chatId or userId', () => {
    const service = createDiceService();
    const rolled = service.rollDice({
      chatId: TEST_CHAT_ID,
      userId: TEST_USER_ID,
      sides: 20,
      modifier: 0,
      difficulty: null,
      biasMode: 'fair',
      reason: null,
    });

    expect(() =>
      service.verifyRollToken(rolled.rollToken, 'other-chat-id', TEST_USER_ID),
    ).toThrow(InvalidRollTokenException);

    expect(() =>
      service.verifyRollToken(
        rolled.rollToken,
        TEST_CHAT_ID,
        TEST_OTHER_USER_ID,
      ),
    ).toThrow(InvalidRollTokenException);
  });

  it('U-DIC-08 [REG-SEC-02]: prevents replay by rejecting a second verification of the same rollToken', () => {
    const service = createDiceService();
    const rolled = service.rollDice({
      chatId: TEST_CHAT_ID,
      userId: TEST_USER_ID,
      sides: 20,
      modifier: 1,
      difficulty: 10,
      biasMode: 'fair',
      reason: null,
    });

    expect(
      service.consumeRollToken(rolled.rollToken, TEST_CHAT_ID, TEST_USER_ID),
    ).toEqual(rolled.diceRoll);

    expect(() =>
      service.consumeRollToken(rolled.rollToken, TEST_CHAT_ID, TEST_USER_ID),
    ).toThrow(InvalidRollTokenException);
  });

  it('U-DIC-09 [REG-LOG-13]: factors positive modifier into ratio interpretation when difficulty is null', () => {
    mockedRandomInt.mockReturnValueOnce(10);
    const service = createDiceService();

    const rolled = service.rollDice({
      chatId: TEST_CHAT_ID,
      userId: TEST_USER_ID,
      sides: 20,
      modifier: 4,
      difficulty: null,
      biasMode: 'fair',
      reason: null,
    });

    // chosenRoll=10, modifier=+4 => total=14 => 14/20 = 0.70 >= 0.65 => success
    expect(rolled.diceRoll.total).toBe(14);
    expect(rolled.diceRoll.outcome).toBe('success');
  });
});

/**
 * Unit tests for HandoffNegotiationService.transferContext().
 */

import { describe, expect, it, vi, beforeEach, afterEach } from 'vitest';

// ─── Hoisted mocks for message-bus (vi.mock factories are hoisted) ───────

const { mockBusPublish, mockBusSubscribe, mockBusUnsubscribe } = vi.hoisted(() => ({
  mockBusPublish: vi.fn().mockResolvedValue(undefined),
  mockBusSubscribe: vi.fn().mockReturnValue('sub-001'),
  mockBusUnsubscribe: vi.fn(),
}));

vi.mock('./agent-registry', () => ({
  agentRegistry: {
    getAgent: vi.fn(() => undefined),
  },
}));

vi.mock('./message-bus', () => ({
  agentMessageBus: {
    publish: mockBusPublish,
    subscribe: mockBusSubscribe,
    unsubscribe: mockBusUnsubscribe,
    unsubscribeAgent: vi.fn(),
  },
}));

vi.mock('../../trace/trace-recorder', () => ({
  getTraceRecorder: vi.fn(() => ({
    record: vi.fn(),
  })),
}));

// ─── Imports ──────────────────────────────────────────────────────────────

import { HandoffNegotiationService } from './handoff-negotiation';
// ─── Helpers ──────────────────────────────────────────────────────────────

function createService(): HandoffNegotiationService {
  return new HandoffNegotiationService();
}

const sampleContext = {
  task: 'Implement authentication module',
  intermediateArtifacts: {
    'prd-1': { title: 'Auth PRD', requirements: ['OAuth2', 'JWT'] },
    'architecture-1': { title: 'Auth Architecture', diagram: '...' },
  },
};

async function createSession(service: HandoffNegotiationService): Promise<string> {
  const session = await service.requestHandoff(
    'agent-a',
    'agent-b',
    'Implement auth',
    'code-review',
  );
  return session.id;
}

// ─── Tests: transferContext ───────────────────────────────────────────────

describe('transferContext', () => {
  let service: HandoffNegotiationService;

  beforeEach(() => {
    vi.clearAllMocks();
    service = createService();
  });

  afterEach(() => {
    service.reset();
  });

  it('returns false when session does not exist', async () => {
    const result = await service.transferContext('nonexistent', sampleContext);
    expect(result).toBe(false);
  });

  it('stores the full context on the session and marks it in progress', async () => {
    const sessionId = await createSession(service);
    const result = await service.transferContext(sessionId, sampleContext);

    expect(result).toBe(true);
    const session = service.getSession(sessionId);
    expect(session?.context).toEqual(sampleContext);
    expect(session?.status).toBe('in_progress');
  });

  it('publishes the full context on the bus', async () => {
    const sessionId = await createSession(service);
    await service.transferContext(sessionId, sampleContext);

    const call = mockBusPublish.mock.calls.find(
      (c) => c[0] === `handoff.${sessionId}.context_transferred`,
    );
    expect(call).toBeDefined();
    expect(call![1]).toEqual(sampleContext);
  });

  it('records a context-transferred trace entry with the artifact count', async () => {
    const sessionId = await createSession(service);
    await service.transferContext(sessionId, sampleContext);

    const traceEntry = service.getSession(sessionId)?.traceEntries.find(
      (e) => e.type === 'context_transferred',
    );
    expect(traceEntry?.detail).toBe('Context transferred: 2 artifacts');
  });
});

import type { ServerSession } from '../session/ServerSession.js';
import type { WebSocketMockCall, WebSocketMockPushResult, WebSocketMockRule } from '@fliwright/core';
import type { WebSocketMockProfileEntry, WebSocketMockPushTemplate } from '../types.js';

export class WebSocketMockService {
  async isSupported(driver: ServerSession): Promise<boolean> {
    return driver.websocketMock.isSupported();
  }

  async applyProfile(driver: ServerSession, profile: WebSocketMockProfileEntry): Promise<void> {
    await driver.websocketMock.setRules(profile.profile.rules);
  }

  async clearRules(driver: ServerSession): Promise<void> {
    await driver.websocketMock.clearRules();
  }

  async sendPush(driver: ServerSession, push: WebSocketMockPushTemplate): Promise<WebSocketMockPushResult> {
    return driver.websocketMock.push(push);
  }

  async getActiveRules(driver: ServerSession): Promise<WebSocketMockRule[]> {
    return driver.websocketMock.getRules();
  }

  async getCalls(driver: ServerSession): Promise<WebSocketMockCall[]> {
    return driver.websocketMock.getCalls();
  }

  async clearCalls(driver: ServerSession): Promise<void> {
    await driver.websocketMock.clearCalls();
  }
}

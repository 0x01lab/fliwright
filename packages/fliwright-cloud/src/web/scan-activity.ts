import { useQueryClient } from '@tanstack/react-query';
import type { CatalogScanQueueReason } from '../catalog-scan-status.js';
import { queryKeyForPath } from './query.js';

export const scanQueueLabels: Record<CatalogScanQueueReason, string> = {
  no_worker: '尚未注册 Worker 主机',
  project_not_assigned: '尚无 Worker 获得此项目的扫描权限',
  scanner_disconnected: '扫描服务未连接',
  project_busy: '此项目已有扫描在运行',
  workers_busy: '可用 Worker 正在扫描其他项目',
  waiting: '等待 Worker 领取',
};

export const scanActivityPath = '/api/scan-activity';

export function useRefreshScanActivity() {
  const client = useQueryClient();
  return () => client.invalidateQueries({ queryKey: queryKeyForPath(scanActivityPath) });
}

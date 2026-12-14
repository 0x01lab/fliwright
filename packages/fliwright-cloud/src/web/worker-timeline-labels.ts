import type { WorkerTimelineSpan } from '@fliwright/cloud-protocol';

const phases: Record<WorkerTimelineSpan['phase'], string> = {
  'execution.prepare': '准备执行进程', 'project.local': '校验本地项目', 'repository.checkout': '获取测试代码', 'dependencies.install': '安装项目依赖',
  'device.reset.before': '准备测试设备', 'app.launch': '启动 Flutter App', 'app.verify': '验证测试连接',
  'tests.run': '运行测试', 'artifacts.export': '导出测试报告', 'processes.stop': '停止执行进程',
  'report.publish': '发布测试报告', 'device.reset.after': '清理测试设备',
  'native.acquire': '获取原生设备租约', 'native.build': '构建 Android App', 'native.install': '安装 Android App',
  'native.stop': '停止 Android App', 'native.prepare': '准备原生设备状态', 'native.launch': '启动已安装 App',
  'native.verify': '验证原生启动与 VM', 'native.cleanup': '恢复原生设备状态', 'native.release': '释放原生设备租约',
  'native.attempt': '原生 App attempt',
};
const operations: Record<string, string> = { clone: '克隆仓库', fetch: '获取提交', checkout: '检出代码', verify_sha: '校验提交', command: '命令', 'publication.prepare': '准备发布', 'publication.commit': '提交报告' };
export const workerSpanStatuses = { running: '进行中', succeeded: '成功', failed: '失败', interrupted: '已中断', unknown: '结束时间未知' };
export const workerMilestoneLabels = { 'app.process_started': '已观测 App 进程', 'app.started': 'App 已启动', 'vm.endpoint_observed': '已观测 VM Service' };
export const workerDuration = (ms: number) => ms < 1000 ? `${Math.round(ms)} ms` : `${(ms / 1000).toFixed(1)} s`;
export const workerSpanLabel = (span: WorkerTimelineSpan) => span.operation ? `${operations[span.operation] ?? span.operation}${span.commandIndex === undefined ? '' : ` #${span.commandIndex + 1}`}`
  : span.phase === 'native.attempt' ? `${phases[span.phase]} #${span.attemptOrdinal ?? '?'}` : phases[span.phase];


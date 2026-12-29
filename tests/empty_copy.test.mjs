import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scheduleEmpty, homeRadarEmpty, radarUnset, radarNever, activityEmpty, sleepEmpty } from '../web/empty-copy.js';

for (const flag of [undefined, false, 1, 'true', true]) {
  test('空状态逐句核对，manage_schedule = ' + JSON.stringify(flag), () => {
    const data = { health_synced: false, ...(flag === undefined ? {} : { manage_schedule: flag }) };
    const managed = flag === true;
    assert.equal(scheduleEmpty(data), managed ? '今天还没有安排' : '今天还没排，早上的定时任务跑完就有');
    assert.equal(scheduleEmpty({ ...data, error: '读取出错' }), '读取出错');
    assert.equal(homeRadarEmpty(data), managed ? '暂无前沿，打开前沿页查看设置方法' : '今天没有够好的');
    assert.equal(homeRadarEmpty({ ...data, stale: true, date: '2027-01-01' }), '今天的还没整理出来');
    assert.equal(homeRadarEmpty({ ...data, next_at: '08:30' }), '今天没有够好的');
    assert.equal(radarUnset(data), managed ? '来源还没配好，请按说明书配置 radar_domains 并运行抓取脚本' : '来源还没配好');
    assert.equal(radarNever(data, null), managed ? '还没抓过，请按说明书运行前沿抓取脚本' : '还没抓过，抓完第一次就有了');
    assert.equal(radarNever(data, '明天'), '还没抓过，抓完第一次就有了');
    assert.equal(activityEmpty(data), managed ? '暂无活动记录，可用 FreeReps 同步苹果健康' : '手表没有数据，戴上就会有');
    assert.equal(sleepEmpty(data), managed ? '暂无睡眠记录，可用 FreeReps 同步睡眠' : '手表没有数据');
    assert.equal(activityEmpty({ ...data, health_synced: true }), '手表没有数据，戴上就会有');
    assert.equal(sleepEmpty({ ...data, health_synced: true }), '手表没有数据');
  });
}

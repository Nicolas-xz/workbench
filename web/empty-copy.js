// 旧配置没有托管标记，沿用原来的提示。只有 JSON 布尔值 true 打开新手提示。
const managed = data => data.manage_schedule === true;
const NOT_SCHEDULED = '今天还没排，早上的定时任务跑完就有';

export const scheduleEmpty = day => day.error || (managed(day) ? '今天还没有安排' : NOT_SCHEDULED);

export const homeRadarEmpty = data => managed(data) && !data.date && !data.next_at
  ? '暂无前沿，打开前沿页查看设置方法'
  : data.stale ? '今天的还没整理出来' : '今天没有够好的';

export const radarUnset = data => managed(data)
  ? '来源还没配好，请按说明书配置 radar_domains 并运行抓取脚本' : '来源还没配好';
export const radarNever = (data, next) => managed(data) && !next
  ? '还没抓过，请按说明书运行前沿抓取脚本' : '还没抓过，抓完第一次就有了';

const needsSync = body => managed(body) && body.health_synced === false;
export const activityEmpty = body => needsSync(body)
  ? '暂无活动记录，可用 FreeReps 同步苹果健康' : '手表没有数据，戴上就会有';
export const sleepEmpty = body => needsSync(body)
  ? '暂无睡眠记录，可用 FreeReps 同步睡眠' : '手表没有数据';

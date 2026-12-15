const reply = (status, body) => Response.json(body,{ status, headers:{ 'Cache-Control':'no-store' } });

export class Quotas {
  constructor(ctx) {
    this.ctx = ctx;
    this.sql = ctx.storage.sql;
    this.sql.exec('CREATE TABLE IF NOT EXISTS counts (key TEXT PRIMARY KEY, count INTEGER NOT NULL, expires INTEGER NOT NULL)');
    this.sql.exec('CREATE INDEX IF NOT EXISTS counts_expiry ON counts(expires)');
  }

  async scheduleCleanup() {
    const next = this.sql.exec('SELECT MIN(expires) AS next FROM counts').one().next;
    if (next === null) return;
    const alarm = await this.ctx.storage.getAlarm();
    if (alarm !== next * 1000) await this.ctx.storage.setAlarm(next * 1000);
  }

  async alarm() {
    await this.ctx.blockConcurrencyWhile(async () => {
      this.sql.exec('DELETE FROM counts WHERE expires <= ?',Math.floor(Date.now() / 1000));
      await this.scheduleCleanup();
    });
  }

  async fetch(request) {
    const { bucket, client, perMinute, perDay } = await request.json();
    return this.ctx.blockConcurrencyWhile(async () => {
      const now = Math.floor(Date.now() / 1000);
      const minute = Math.floor(now / 60);
      const day = Math.floor((now + 28800) / 86400);
      const minuteEnd = (minute + 1) * 60;
      const dayEnd = (day + 1) * 86400 - 28800;
      const globalKey = bucket + ':day:' + day;
      const clientKey = bucket + ':minute:' + minute + ':' + client;
      const result = this.ctx.storage.transactionSync(() => {
        this.sql.exec('DELETE FROM counts WHERE expires <= ?',now);
        const count = key => this.sql.exec('SELECT count FROM counts WHERE key = ?',key).toArray()[0]?.count || 0;
        if (count(globalKey) >= perDay) return reply(429,{ scope:'day',retry:dayEnd - now });
        if (count(clientKey) >= perMinute) return reply(429,{ scope:'minute',retry:minuteEnd - now });
        for (const [key,expires] of [[globalKey,dayEnd],[clientKey,minuteEnd]]) this.sql.exec(
          'INSERT INTO counts VALUES (?, 1, ?) ON CONFLICT(key) DO UPDATE SET count = count + 1',key,expires);
        return reply(200,{ allowed:true });
      });
      await this.scheduleCleanup();
      return result;
    });
  }
}

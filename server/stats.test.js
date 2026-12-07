import { describe, expect, beforeAll, afterAll } from 'vitest';
import mongoose from 'mongoose';
import TestStartup from '../utils/test.startup.js';
import Log from '../../server/models/log.model.js';
import User from '../../server/models/user.model.js';
import { defineStat, forgetStat, readStat, definedStats } from '../../server/controllers/stats.controller.js';

describe('Stats: one description of a kind of data, one endpoint', () => {
    let testStartup;
    let client;
    const day = 24 * 60 * 60 * 1000;
    const dayOf = (ago) => new Date(Date.now() - ago * day).toISOString().slice(0, 10);

    beforeAll(async () => {
        testStartup = new TestStartup('stats');
        await testStartup.initialize();
        client = testStartup.getClient();
    }, 60000);

    afterAll(async () => {
        await testStartup.cleanup();
    }, 30000);

    test('a stat must say what it reads, and one of a person\'s own needs an owner field', () => {
        expect(() => defineStat({ id: 'x', label: 'X' })).toThrow('A stat needs model.');
        expect(() => defineStat({ id: 'x', label: 'X', model: () => Log, at: 'timestamp', measures: { n: { count: true } } })).toThrow('needs an owner field');
        expect(definedStats().map((stat) => stat.id)).toEqual(expect.arrayContaining(['users.signups', 'logs.requests', 'logs.speed', 'billing.credit']));
    });

    test('the list holds what the caller may see: an admin every stat, anyone else only their own kinds', async () => {
        await testStartup.loginAsUser('user');
        const mine = (await client.get('/api/v1/stats/series')).data;
        expect(mine.all).toBe(false);
        expect(mine.stats.map((stat) => stat.id)).toContain('logs.requests');
        expect(mine.stats.map((stat) => stat.id)).not.toContain('users.signups');
        await testStartup.loginAsUser('admin');
        const all = (await client.get('/api/v1/stats/series')).data;
        expect(all.all).toBe(true);
        expect(all.stats.find((stat) => stat.id === 'users.signups')).toMatchObject({ label: 'Sign-ups', chart: 'line', measures: ['signups'], groups: ['role'], access: 'admin' });
    });

    test('a series has every moment, empty ones zero, with a column a measure and its totals', async () => {
        const owner = new mongoose.Types.ObjectId(testStartup.user.id);
        const other = new mongoose.Types.ObjectId(testStartup.admin.id);
        const log = (ago, userId, statusCode, responseTime, method = 'GET') => ({ timestamp: new Date(Date.now() - ago * day - 1000), userId, statusCode, responseTime, method, url: '/stats-test', level: 'info', message: 'stats test' });
        await Log.collection.insertMany([log(0, owner, 200, 100), log(0, owner, 500, 300), log(2, owner, 404, 50, 'POST'), log(2, other, 200, 10), log(40, owner, 200, 10)]);
        const own = await readStat('logs.requests', { userId: testStartup.user.id, days: 7 });
        expect(own.rows).toHaveLength(8);
        expect(own.rows.map((row) => row.at)).toEqual([...own.rows.map((row) => row.at)].sort());
        expect(own.rows.at(-1).at).toBe(dayOf(0));
        const seeded = (row) => ({ requests: row.requests, refused: row.refused, errors: row.errors });
        expect(own.rows.find((row) => row.at === dayOf(2))).toMatchObject({ refused: 1, errors: 0 });
        expect(own.rows.find((row) => row.at === dayOf(0)).errors).toBeGreaterThanOrEqual(1);
        expect(seeded(own.rows.find((row) => row.at === dayOf(5)))).toEqual({ requests: 0, refused: 0, errors: 0 });
        expect(own.keys).toEqual(['requests', 'refused', 'errors']);
        expect(own.totals.refused).toBe(1);

        // Split by a group: a column for each value, of the first measure.
        const byMethod = await readStat('logs.requests', { userId: testStartup.user.id, days: 7, by: 'method' });
        expect(byMethod.keys).toEqual(expect.arrayContaining(['GET', 'POST']));
        expect(byMethod.rows.find((row) => row.at === dayOf(2)).POST).toBe(1);
        expect(byMethod.totals.POST).toBe(1);

        // By the hour and by the month.
        expect((await readStat('logs.requests', { userId: testStartup.user.id, days: 1, every: 'hour' })).rows.length).toBeGreaterThanOrEqual(24);
        const months = await readStat('logs.requests', { userId: testStartup.user.id, days: 60, every: 'month' });
        expect(months.rows.at(-1).at).toBe(new Date().toISOString().slice(0, 7));
        expect(months.rows.reduce((sum, row) => sum + row.refused, 0)).toBe(1);

        // An average is an average, not a sum.
        const speed = await readStat('logs.speed', { userId: testStartup.user.id, days: 7 });
        expect(speed.rows.find((row) => row.at === dayOf(2)).ms).toBe(50);
        await Log.collection.deleteMany({ url: '/stats-test' });
    });

    test('the endpoint answers a person with their own figures and only an admin with everyone\'s', async () => {
        await testStartup.loginAsUser('user');
        const mine = await client.get('/api/v1/stats/series/logs.requests?days=7');
        expect(mine.status).toBe(200);
        expect(mine.data).toMatchObject({ scope: 'mine', every: 'day', days: 7, stat: { id: 'logs.requests', chart: 'stacked' } });
        expect(mine.data.rows).toHaveLength(8);
        expect((await client.get('/api/v1/stats/series/logs.requests?scope=all', { validateStatus: () => true })).status).toBe(403);
        expect((await client.get('/api/v1/stats/series/users.signups', { validateStatus: () => true })).status).toBe(404);
        expect((await client.get('/api/v1/stats/series/no.such', { validateStatus: () => true })).status).toBe(404);
        expect((await client.get('/api/v1/stats/series/logs.requests?by=colour', { validateStatus: () => true })).data.message).toContain('It can be split by: method, status.');
        expect((await client.get('/api/v1/stats/series/logs.requests?days=99999')).data.days).toBe(365);

        await testStartup.loginAsUser('admin');
        const everyone = await client.get('/api/v1/stats/series/logs.requests?scope=all&days=7');
        expect(everyone.data.scope).toBe('all');
        const signups = (await client.get('/api/v1/stats/series/users.signups?days=7')).data;
        expect(signups.scope).toBe('all');
        expect(signups.totals.signups).toBe(await User.countDocuments({ createdAt: { $gte: new Date(Date.now() - 7 * day) } }));
    });

    test('an app adds a stat of its own with one description', async () => {
        defineStat({ id: 'test.logins', label: 'Test stat', model: () => Log, at: 'timestamp', owner: 'userId', match: { url: '/stats-own' }, measures: { hits: { count: true } } });
        await Log.collection.insertOne({ timestamp: new Date(Date.now() - 1000), userId: new mongoose.Types.ObjectId(testStartup.user.id), url: '/stats-own', method: 'GET', statusCode: 200, level: 'info', message: 'own' });
        await testStartup.loginAsUser('user');
        const answer = (await client.get('/api/v1/stats/series/test.logins?days=3')).data;
        expect(answer.stat).toMatchObject({ id: 'test.logins', chart: 'line', access: 'own', measures: ['hits'] });
        expect(answer.totals.hits).toBe(1);
        forgetStat('test.logins');
        await Log.collection.deleteMany({ url: '/stats-own' });
        expect((await client.get('/api/v1/stats/series/test.logins', { validateStatus: () => true })).status).toBe(404);
    });
});

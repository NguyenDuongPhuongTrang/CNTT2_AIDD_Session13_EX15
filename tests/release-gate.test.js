import {after, before, describe, it} from 'node:test';
import assert from 'node:assert/strict';
import {spawn} from 'node:child_process';
import {mkdtempSync, rmSync} from 'node:fs';
import {createServer} from 'node:net';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {getCurrentLocalDateTime} from '../src/date.js';
import {startServer} from './server-helper.js';

const projectRoot = fileURLToPath(new URL('..', import.meta.url));

const getFreePort = () =>
  new Promise((resolve) => {
    const probe = createServer();
    probe.listen(0, '127.0.0.1', () => {
      const {port} = probe.address();
      probe.close(() => resolve(port));
    });
  });

async function startServerWithEnv(extraEnv = {}) {
  const tempDir = mkdtempSync(join(tmpdir(), 'gate-tz-test-'));
  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const child = spawn(process.execPath, ['server/index.js'], {
    cwd: projectRoot,
    env: {...process.env, PORT: String(port), DB_PATH: join(tempDir, 'test.db'), ...extraEnv},
    stdio: 'ignore',
  });

  const api = async (path, options = {}) => {
    const response = await fetch(`${baseUrl}${path}`, {headers: {'content-type': 'application/json'}, ...options});
    return {status: response.status, body: await response.json()};
  };

  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    try {
      await api('/api/health');
      break;
    } catch {
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }

  const stop = async () => {
    if (child.exitCode === null) {
      await new Promise((resolve) => {
        child.once('exit', resolve);
        child.kill();
      });
    }
    rmSync(tempDir, {recursive: true, force: true});
  };

  return {api, baseUrl, stop};
}

describe('Release Gate', () => {
  let server;

  before(async () => {
    server = await startServer();
  });

  after(async () => {
    await server.stop();
  });

  it('G1: máy chủ không tắt vì dữ liệu hỏng (malformed JSON, URL, params)', async () => {
    const malformedBodies = ['{bad', 'null', '[]', '"text"', '123'];
    for (const body of malformedBodies) {
      const createRes = await server.api('/api/bookings', {method: 'POST', body});
      assert.equal(createRes.status, 400);

      const cancelRes = await server.api('/api/bookings/1/cancel', {method: 'PATCH', body});
      assert.equal(cancelRes.status, 400);

      const rescheduleRes = await server.api('/api/bookings/1/reschedule', {method: 'PATCH', body});
      assert.equal(rescheduleRes.status, 400);
    }

    const badRoomQuery = await server.api('/api/rooms?minCapacity=abc');
    assert.equal(badRoomQuery.status, 400);

    const health = await server.api('/api/health');
    assert.equal(health.status, 200);
    assert.deepEqual(health.body, {ok: true});
  });

  it('G2: dữ liệu quá lớn bị từ chối (body > 64KB trả 413; title/owner quá dài trả 400)', async () => {
    const hugePayload = JSON.stringify({
      roomId: 1,
      owner: 'Nam',
      title: 'A'.repeat(70 * 1024),
      date: '2030-06-01',
      startTime: '09:00',
      endTime: '10:00',
    });

    const postTooLarge = await server.api('/api/bookings', {method: 'POST', body: hugePayload});
    assert.equal(postTooLarge.status, 413, `Expected 413 for >64KB POST body, got ${postTooLarge.status}`);

    const cancelTooLarge = await server.api('/api/bookings/1/cancel', {
      method: 'PATCH',
      body: JSON.stringify({scope: 'single', pad: 'X'.repeat(70 * 1024)}),
    });
    assert.equal(cancelTooLarge.status, 413, `Expected 413 for >64KB cancel body, got ${cancelTooLarge.status}`);

    const rescheduleTooLarge = await server.api('/api/bookings/1/reschedule', {
      method: 'PATCH',
      body: JSON.stringify({startTime: '09:00', endTime: '10:00', pad: 'X'.repeat(70 * 1024)}),
    });
    assert.equal(rescheduleTooLarge.status, 413, `Expected 413 for >64KB reschedule body, got ${rescheduleTooLarge.status}`);

    const longTitleRes = await server.api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 1,
        owner: 'Nam',
        title: 'T'.repeat(201),
        date: '2030-06-02',
        startTime: '09:00',
        endTime: '10:00',
      }),
    });
    assert.equal(longTitleRes.status, 400, `Expected 400 for >200 char title, got ${longTitleRes.status}`);

    const longOwnerRes = await server.api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 1,
        owner: 'N'.repeat(101),
        title: 'Họp ngắn',
        date: '2030-06-02',
        startTime: '10:00',
        endTime: '11:00',
      }),
    });
    assert.equal(longOwnerRes.status, 400, `Expected 400 for >100 char owner, got ${longOwnerRes.status}`);

    const health = await server.api('/api/health');
    assert.equal(health.status, 200);
  });

  it('G3: kết quả không phụ thuộc múi giờ máy chủ (UTC, America/New_York, Asia/Tokyo)', async () => {
    const fixedInstant = new Date('2030-07-15T02:00:00Z'); // 09:00 giờ Việt Nam (UTC+7)
    assert.deepEqual(getCurrentLocalDateTime(fixedInstant), {date: '2030-07-15', time: '09:00'});

    const timezones = ['UTC', 'America/New_York', 'Asia/Tokyo'];
    const statuses = [];

    for (const tz of timezones) {
      const tzServer = await startServerWithEnv({TZ: tz});
      try {
        // Seed booking đã qua (2020-01-01) và booking tương lai (2032-01-01)
        const pastRes = await tzServer.api('/api/bookings', {
          method: 'POST',
          body: JSON.stringify({
            roomId: 1,
            owner: 'Nam',
            title: 'Lịch quá khứ',
            date: '2020-01-01',
            startTime: '09:00',
            endTime: '10:00',
          }),
        });
        assert.equal(pastRes.status, 201);

        const futureRes = await tzServer.api('/api/bookings', {
          method: 'POST',
          body: JSON.stringify({
            roomId: 1,
            owner: 'Nam',
            title: 'Lịch tương lai',
            date: '2032-01-01',
            startTime: '09:00',
            endTime: '10:00',
          }),
        });
        assert.equal(futureRes.status, 201);

        const list = (await tzServer.api('/api/bookings?owner=Nam')).body;
        const past = list.find((b) => b.date === '2020-01-01');
        const future = list.find((b) => b.date === '2032-01-01');

        const cancelPast = await tzServer.api(`/api/bookings/${past.id}/cancel`, {method: 'PATCH', body: '{}'});
        const cancelFuture = await tzServer.api(`/api/bookings/${future.id}/cancel`, {method: 'PATCH', body: '{}'});
        statuses.push({tz, cancelPast: cancelPast.status, cancelFuture: cancelFuture.status});
      } finally {
        await tzServer.stop();
      }
    }

    for (const item of statuses) {
      assert.equal(item.cancelPast, 409, `Expected 409 for past booking in TZ=${item.tz}`);
      assert.equal(item.cancelFuture, 200, `Expected 200 for future booking in TZ=${item.tz}`);
    }
  });

  it('G4: dữ liệu người dùng không bị mất khi hủy hoặc sửa', async () => {
    const createRes = await server.api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 2,
        owner: 'Nam',
        title: 'Họp bảo toàn dữ liệu',
        date: '2031-08-10',
        startTime: '09:00',
        endTime: '10:00',
      }),
    });
    assert.equal(createRes.status, 201);

    // Tạo thêm lịch thứ 2 để thử xung đột khi đổi giờ
    const conflictCreate = await server.api('/api/bookings', {
      method: 'POST',
      body: JSON.stringify({
        roomId: 2,
        owner: 'Hà',
        title: 'Lịch chặn',
        date: '2031-08-10',
        startTime: '14:00',
        endTime: '15:00',
      }),
    });
    assert.equal(conflictCreate.status, 201);

    let list = (await server.api('/api/bookings?owner=Nam')).body;
    const target = list.find((b) => b.date === '2031-08-10' && b.title === 'Họp bảo toàn dữ liệu');
    assert.ok(target);

    // Đổi giờ thất bại (trùng lịch) -> giữ nguyên giờ gốc và thông tin
    const badReschedule = await server.api(`/api/bookings/${target.id}/reschedule`, {
      method: 'PATCH',
      body: JSON.stringify({startTime: '14:00', endTime: '15:00'}),
    });
    assert.equal(badReschedule.status, 409);

    list = (await server.api('/api/bookings?owner=Nam')).body;
    const afterBadReschedule = list.find((b) => b.id === target.id);
    assert.equal(afterBadReschedule.startTime, '09:00');
    assert.equal(afterBadReschedule.endTime, '10:00');
    assert.equal(afterBadReschedule.title, 'Họp bảo toàn dữ liệu');

    // Đổi giờ hợp lệ -> chỉ đổi giờ, các trường khác giữ nguyên
    const okReschedule = await server.api(`/api/bookings/${target.id}/reschedule`, {
      method: 'PATCH',
      body: JSON.stringify({startTime: '10:30', endTime: '11:30'}),
    });
    assert.equal(okReschedule.status, 200);

    list = (await server.api('/api/bookings?owner=Nam')).body;
    const afterOkReschedule = list.find((b) => b.id === target.id);
    assert.equal(afterOkReschedule.startTime, '10:30');
    assert.equal(afterOkReschedule.endTime, '11:30');
    assert.equal(afterOkReschedule.owner, 'Nam');
    assert.equal(afterOkReschedule.title, 'Họp bảo toàn dữ liệu');
    assert.equal(afterOkReschedule.roomId, 2);

    // Hủy lịch -> không xóa bản ghi, đổi status thành cancelled và giữ nguyên thông tin
    const cancelRes = await server.api(`/api/bookings/${target.id}/cancel`, {
      method: 'PATCH',
      body: '{}',
    });
    assert.equal(cancelRes.status, 200);

    list = (await server.api('/api/bookings?owner=Nam')).body;
    const afterCancel = list.find((b) => b.id === target.id);
    assert.ok(afterCancel, 'Booking must not be deleted on cancel');
    assert.equal(afterCancel.status, 'cancelled');
    assert.equal(afterCancel.title, 'Họp bảo toàn dữ liệu');
    assert.equal(afterCancel.startTime, '10:30');
    assert.equal(afterCancel.endTime, '11:30');
  });

  it('G5: API chính hoạt động bình thường trên DB tạm', async () => {
    const rooms = await server.api('/api/rooms?date=2027-03-15&minCapacity=8');
    assert.equal(rooms.status, 200);
    assert.equal(rooms.body.length, 2);
  });
});

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {loadVideoRoutes, videoRouteForState, videoStartState, VIDEO_WORLD_BASE} from '../src/routes.mjs';
import {startReplay} from './replay.mjs';
import {exportRoute} from '../src/routefile.mjs';
import {LANGS, setLang, tx} from '../src/i18n.mjs';
import {Tracker} from '../src/tracker.mjs';
import {buildNetwork} from '../src/network.mjs';
import {buildTerrain} from '../src/terrain.mjs';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'zidekick-video-'));
try {
    const xml = hash => `<VERSION>0</VERSION>
      <route mapID="14" name="example" nameHash="${hash}" distanceInMeters="200"
        ascentInMeters="0" leadinDistanceInMeters="10" supportedLaps="1"/>
      <leadinhighrescheckpoint>
        <entry road="27062" dir="1" time="0.001" x="0" y="0" z="0"/>
        <entry road="27062" dir="1" time="0.002" x="1000" y="0" z="0"/>
      </leadinhighrescheckpoint>
      <highrescheckpoint>
        <entry road="27062" dir="1" time="0.002" x="1000" y="0" z="0"/>
        <entry road="27062" dir="1" time="0.01" x="11000" y="0" z="0"/>
        <entry road="27062" dir="1" time="0.02" x="21000" y="0" z="0"/>
      </highrescheckpoint>`;
    fs.writeFileSync(path.join(dir, '123'), xml(123));
    fs.writeFileSync(path.join(dir, '456'), '<VERSION>0</VERSION><route');
    fs.writeFileSync(path.join(dir, '789'), Buffer.from([0xff, 0xd8, 0xff, 0xe0]));
    if (process.platform === 'darwin') {
        fs.writeFileSync(path.join(dir, 'not-a-cache-entry'), xml(999));
        fs.symlinkSync('not-a-cache-entry', path.join(dir, '999'));
        fs.symlinkSync('.', path.join(dir, 'linked-cache'));
        assert.equal(loadVideoRoutes(path.join(dir, 'linked-cache')).byHash.size, 0);
    }
    const db = loadVideoRoutes(dir);
    assert.equal(db.byHash.size, 1);
    const route = db.byHash.get(123);
    assert.equal(route.world, VIDEO_WORLD_BASE + 123);
    assert.equal(route.selectable, false);
    const spawn = {roadId: 27062, roadTime: 0.000314, x: -200, z: 0, forward: true};
    assert.equal(videoRouteForState(db, spawn, 123), route);
    assert.equal(videoRouteForState(db, {...spawn, roadId: 99999}, 123), null);
    assert.equal(videoRouteForState(db, {...spawn, x: 900000}, 123), null);
    const tracker = new Tracker(route);
    assert.equal(tracker.update(videoStartState(route, spawn), 1000).onRoute, true);
    const moving = {...spawn, roadTime: 0.01, x: 11000};
    assert.equal(videoStartState(route, moving), moving);
    assert.equal(tracker.update(moving, 3000).onRoute, true);
    assert.ok(buildNetwork([route]).lines.length);
    assert.ok(buildTerrain([route]).nx > 0);
    if (process.platform === 'darwin') await testServer(dir, route, spawn, moving);
    console.log('Zwift Video cache tests passed.');
} finally { fs.rmSync(dir, {recursive: true, force: true}); }

// Das Nachspielen benutzt einen eigenen Mochi-Cache und schickt keine Eingaben an Zwift.
async function testServer(home, route, spawn, moving) {
    const cache = path.join(home, 'Library', 'Caches', 'Zwift', 'mochi');
    fs.mkdirSync(cache, {recursive: true});
    fs.copyFileSync(path.join(home, '123'), path.join(cache, '123'));
    fs.writeFileSync(path.join(cache, '321'), fs.readFileSync(path.join(cache, '123'), 'utf8')
        .replace('nameHash="123"', 'nameHash="321"').replaceAll('27062', '27063'));
    const fixture = path.join(home, 'video.jsonl');
    const road = {courseId: 7, roadId: 7, forward: true, roadTime: 0.5, x: 100, z: 100, portal: false};
    const rows = [
        {logLine: 'RouteComputer route-set routeHash=123 worldId=14 route=Video'},
        {t: 1000, state: {...spawn, portal: true, courseId: 18}},
        {t: 3000, state: {...moving, portal: true, courseId: 18}},
        {logLine: 'RouteComputer route-set routeHash=321 worldId=14 route=Video'},
        {t: 4000, state: {...moving, roadId: 27063, portal: true, courseId: 18}},
        // Das Log nennt noch das Video, jetzt kommt aber eine normale Londoner Straße.
        {t: 5000, state: {...road, routeId: 123}},
        {t: 7000, state: road},
    ];
    fs.writeFileSync(fixture, rows.map(row => JSON.stringify(row)).join('\n'));
    const args = ['--ohne-landkarte', '--zwift-install', home, '--zwift-daten', home];
    const env = {...process.env, HOME: home, ZK_TEST_REMOTE: '1'};
    // Neither initial loading nor an unknown portal road may read HOME's cache in a normal replay.
    const isolated = await startReplay(fixture, 8827, args, env);
    try { assert.ok(!(await isolated.step(2)).status.route?.video); }
    finally { isolated.stop(); }

    const srv = await startReplay(fixture, 8825, [...args, '--video-cache', cache], env);
    try {
        const {call, step} = srv;
        const get = url => call(url, undefined, 'GET');
        const remote = url => fetch('http://127.0.0.1:8825' + url, {headers: {'x-zk-test-remote': '1'}});
        assert.equal((await (await remote('/api/status')).json()).paired, false);
        async function hidden(hash) {
            const urls = ['/api/route/' + hash, ...['network', 'terrain', 'land'].map(k => `/api/${k}/${VIDEO_WORLD_BASE + hash}`)];
            for (const url of urls) assert.equal((await remote(url)).status, 404, url);
            assert.deepEqual(await call('/api/select', {hash}), await call('/api/select', {hash: 9876543}));
        }
        await hidden(123);
        await hidden(321);
        const {status} = await step(2);
        await hidden(321);
        const visible = await remote('/api/route/123');
        assert.equal(visible.status, 200);
        assert.equal(visible.headers.get('cache-control'), 'no-store');
        assert.equal((await remote(`/api/land/${route.world}`)).status, 404);
        assert.equal((await remote(`/api/network/${route.world}`)).status, 200);
        assert.equal(status.route.video, true);
        assert.equal(status.track.onRoute, true);
        assert.equal(status.steer, false);
        assert.deepEqual(status.offers, []);
        assert.equal((await get('/api/route/123')).video, true);
        assert.ok((await get(`/api/network/${route.world}`)).lines.length);
        assert.ok((await get(`/api/terrain/${route.world}`)).nx > 0);
        assert.equal((await get('/api/plan/worlds')).current, null);
        const moved = await step(1);
        assert.ok(moved.status.track.u > status.track.u);
        for (const lang of LANGS) {
            setLang(lang);
            await call('/api/settings', {lang});
            const steer = await call('/api/steer', {dir: 'uturn'});
            assert.equal(steer.ok, false);
            assert.equal(steer.reason, tx('Abbiegen ist auf Zwift-Video-Routen nicht verfügbar.', 'Steering is unavailable on Zwift Video routes.'));
            const pick = await call('/api/select', {hash: route.hash});
            assert.equal(pick.error, tx('Video-Routen werden in Zwift ausgewählt.', 'Video routes are selected in Zwift.'));
        }
        assert.equal((await call('/api/steer', {auto: true})).ok, false);
        const waypoints = [0, 1].map(i => ({road: route.lap.road[i], rt: route.lap.t[i], x: route.lap.x[i], z: route.lap.z[i]}));
        const plan = {name: 'Example', world: route.world, waypoints, loop: false};
        const before = await get('/api/own');
        for (const endpoint of ['/api/plan/snap', '/api/plan/route', '/api/own']) {
            assert.ok((await call(endpoint, plan)).error, endpoint);
        }
        assert.ok((await call('/api/own/import', {route: exportRoute(plan), save: true})).error);
        assert.deepEqual(await get('/api/own'), before);
        assert.equal((await step(2)).status.route.hash, 321);
        assert.equal((await remote('/api/route/321')).status, 200);
        await hidden(123); // inklusive der bereits berechneten Karte
        for (let i = 0; i < 2; i++) {
            const result = await step(1);
            assert.equal(result.status.route, null);
            assert.equal(result.status.world, 3);
            assert.equal(result.status.steer, true);
            assert.deepEqual(result.sent, []);
            await hidden(123);
            await hidden(321);
        }
    } finally { srv.stop(); }
}

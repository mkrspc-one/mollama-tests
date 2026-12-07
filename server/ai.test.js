import crypto from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { Readable } from 'node:stream';
import { describe, test, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import TestStartup from '../utils/test.startup.js';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import mongoose from 'mongoose';
import { Server } from '../../server/server.js';
import { Rental } from '../../server/models/ai.model.js';
import { setHyperstackFetch, setRunpodFetch, machinePrefix } from '../../server/middleware/ai.middleware.js';
import { balanceOf, addCredit, charge, settle } from '../../server/controllers/billing.controller.js';
import { RENTAL_RULES, rentalsOn, rentalsSafeHere, cardKey, rentalPrice, rentalSpent, watchRentals, sweepRentals, compareRentals } from '../../server/controllers/ai.controller.js';
import { getNotificationService } from '../../server/middleware/app.middleware.js';
import { ROLES, RIGHTS, hasRight, RIGHT_ASSIGNMENT } from '../../server/config/rights.js';
import {
    setOllamaClientFactory, resetOllamaClientFactory, createOllamaClient, createCloudClient, setLibraryFetch, parseLibrary, parseParameters, parseLibrarySizes, friendlyName,
    mapOllamaError, OllamaError, ERROR_CODES,
    parseNvidiaSmi, appleGpus, parseDisplayAdapters, detectHardware,
    fitModel, fitPool, freeHardware, poolShareMb, splitBySpeed, poolSplit, rankCatalogue, memoryNeededMb, VERDICTS,
    GenerationQueue, extractText, estimateTokens, setFilesFetch, setFilesWakeMs, setSandboxClient, releaseSandboxes, PYTHON_HOOK, MAX_ATTACHMENT_BYTES,
    isPublicAddress, setRemoteTransport, MAX_REMOTE_BYTES, setSearchFetch,
    poolGroups, connectionProblems, subnetOf, privateKind, setToolConnector, ToolSignInError, TOOL_HEALTH, TOOL_CATALOGUE, TOOL_LOCAL_CATALOGUE, CLOUD_PROVIDERS, PROVIDER_HEALTH, setCloudFetch, ollamaOnlineNames, runsOnline, seal, unseal, foldersFrom, deviceGateway, DeviceGateway, cloudTitle
} from '../../server/middleware/ai.middleware.js';
import { Training, HubKey, Device, Setting, Download, PersonalModel, Chat, Prompt, Guide, GUIDE_STEPS, MANAGER_GUIDE_STEPS, deviceSchemas, modelSchemas, chatSchemas, promptSchemas, ToolServer, TOOL_HEALTH_STATES, toolSchemas, Provider, PROVIDER_HEALTH_STATES, providerSchemas, Skill, FileSearch, IndexedFile, ArenaRun, ArenaProject, Lab } from '../../server/models/ai.model.js';
import { readLessons, trainSettings, trainNeeds, trainUpdates, trainNotes, settingsProblem, TRAIN_SETTINGS, TRAIN_GROUPS, trainBase, trainCandidates, trainOrigin, trainSearches, setTrainFetch, TRAIN_BASES, downloads, health, queue, SKILLS, DEFAULT_LIBRARY_SKILLS, COMPONENT_PAGES, COMPONENT_VALUES_PAGE, componentFaults, rankSkills, writtenToolCalls, readWordCalls, BUILTIN_TOOLS, waitingPermissions, setPermissionWait, setWordRoom, kitHelp, scriptHelp, kernelHelp, forgetWordy, readTextCalls, callResidue, runawayAt, habitsOf, DRAW_ASKED, fixedColours, todayLine, SKILL_SOURCES, MAX_CHAT_SKILLS, SUGGESTED_SKILLS, setHairlineWait, setToolCallLimit, skillLinks, stopReplies, recoverReplies, cutInput, conversationMb, skillParts, skillInParts, guideReminder, pagesGiven, nearSkill, promisedOnly, linkSummary, poolScene, setPoolRecheck, poolRoutes, gateAddress, forgetCloudList, cloudMatch, CLOUD_RULES, searchSkills, indexSkills, setSkillSearch, skillSearchState, writeSkillIndex, loadSkillIndex, SEARCH_MODEL, SEARCH_RULES, indexEarlier, indexFiles, setSkillRerank, resumeArenaRuns, arenaPlan, arenaHandedCode, arenaFallbackChoice, arenaCloudChoice, arenaRentalReady, setArenaRules, labPassages, labPairs, labClose, labExamItems, modelShape, LAB_EXERCISES, LAB_RULES, hubEntry, mendValues, blankText, sumIn, dropShortOffers, strongSkill, tidyShort, routeOf, setRouteGate, requestNumbers, requestLimits, limitFaults, samplingFor, copySlip, copiedRun, onlyAsks, placeholderIn, SOURCE_ASKED, CANNOT_CHECK, spokenLanguage, redFlagIn, URGENT_CARE, childAsks, readingGrade, claimedUndone, trimTail, VAGUE_ANSWER, plainSearch, applyChanges, takeFromHL, writingFault, copiedExample, indentFault, tidyExports, setBuildPlans, partsMissing, planSize, sizeFault, objectText, scriptAsBuild, turnOnNamed, HERE_NOTES, hereNotes, mendStep, mendRefusal, firstFault, errorLine, mendsGiven, MEND_SAME, MEND_MOST, thinkFor, buildToolsOnly, isBuildSkill, keepsThinking, buildClaim, BUILD_CLAIM_ASK, groundLine, planPieces, piecesFault, PLAN_MAY_BE_WRONG, replan, exportsElsewhere, noModelWhy, exampleGiven, HAIRLINE_GROUND, objectParts, searchRequest, followUpSearch, fileRecallLines } from '../../server/controllers/ai.controller.js';

// What a chat is sent when only the default skills are on: the Components skill, the skill map, today's date, and
// their reminders.
const COMPONENT_GUIDE = SKILLS.find((skill) => skill.id === 'components').text;
const SKILL_MAP = SKILLS.find((skill) => skill.id === 'skill-map').text;
const NOTHING_CAME = 'Nothing came back from it: say plainly that it failed, and say nothing about what it would have given; never make it up.';
const CLOSING_GUIDE = `REMEMBER\n${SKILLS.filter((skill) => skill.source === 'mollama' && skill.default).map((skill) => skill.remember).filter(Boolean).join('\n')}`;

const MB = 1024 * 1024;

let testStartup;
let client;

beforeAll(async () => {
    testStartup = new TestStartup('ai');
    await testStartup.initialize();
    client = testStartup.getClient();
}, 60000);

afterAll(async () => {
    resetOllamaClientFactory();
    await testStartup.cleanup();
}, 30000);

// What was sent to a model that calls functions itself, less the request added after a skill page (guideReminder).
const unreminded = (text) => String(text).replace(/\n\n\[The instructions above are for you to work by\.[^]*$/, '');

describe('Model rights', () => {
    test('MANAGE_MODELS and USE_MODELS exist', () => {
        expect(RIGHTS.MANAGE_MODELS).toBe('MANAGE_MODELS');
        expect(RIGHTS.USE_MODELS).toBe('USE_MODELS');
    });

    test.each([ROLES.OWNER, ROLES.ADMIN])('%s can manage models', (role) => {
        expect(hasRight([role], RIGHTS.MANAGE_MODELS)).toBe(true);
    });

    test.each([ROLES.SUPER_CREATOR, ROLES.CREATOR, ROLES.USER])('%s cannot manage models', (role) => {
        expect(hasRight([role], RIGHTS.MANAGE_MODELS)).toBe(false);
    });

    test.each(Object.values(ROLES))('%s can use models', (role) => {
        expect(hasRight([role], RIGHTS.USE_MODELS)).toBe(true);
    });

    test('a user with several roles gets the highest right', () => {
        expect(hasRight([ROLES.USER, ROLES.ADMIN], RIGHTS.MANAGE_MODELS)).toBe(true);
    });

    test('an unknown or missing role has neither right', () => {
        expect(hasRight(['GUEST'], RIGHTS.USE_MODELS)).toBe(false);
        expect(hasRight([], RIGHTS.MANAGE_MODELS)).toBe(false);
    });

    test('existing rights are unchanged for USER', () => {
        expect(hasRight([ROLES.USER], RIGHTS.MANAGE_OWN_ACCOUNT)).toBe(true);
        expect(hasRight([ROLES.USER], RIGHTS.MANAGE_ALL_USERS)).toBe(false);
        expect(hasRight([ROLES.USER], RIGHTS.CREATE_CONTENT)).toBe(false);
    });
});

const connectionRefusedError = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });

const simpleOllama = ({ up = true, models = ['small:1b', 'medium:7b'] } = {}) => () => ({
    version: async () => {
        if (!up) throw connectionRefusedError();
        return { version: '9.9.9-test' };
    },
    list: async () => {
        if (!up) throw connectionRefusedError();
        return { models: models.map((model) => (typeof model === 'string' ? { name: model } : model)) };
    }
});

describe('Ollama error mapping', () => {
    test.each([
        [connectionRefusedError(), 'OLLAMA_DOWN', 503],
        [{ error: "model 'x:1' not found", status_code: 404 }, 'MODEL_MISSING', 404],
        [{ error: 'something else', status_code: 404 }, 'MODEL_MISSING', 404],
        [{ error: 'model requires more system memory (9.1 GiB) than is available (4.0 GiB)' }, 'OUT_OF_MEMORY', 422],
        [{ error: 'write /models/blob: no space left on device' }, 'DISK_FULL', 422],
        [{ error: 'registry.ollama.ai/library/tiny does not support tools' }, 'NO_TOOL_SUPPORT', 422],
        [{ error: 'input exceeds the maximum context length' }, 'TOO_LONG', 422],
        [{ error: 'pull failed: unexpected EOF' }, 'DOWNLOAD_INTERRUPTED', 502],
        [{ error: 'boom' }, 'UNKNOWN', 502],
        [undefined, 'UNKNOWN', 502]
    ])('maps %o to %s', (input, code, status) => {
        const mapped = mapOllamaError(input);
        expect(mapped).toBeInstanceOf(OllamaError);
        expect(mapped.code).toBe(code);
        expect(mapped.status).toBe(status);
        expect(mapped.message.length).toBeGreaterThan(10);
        expect(mapped.action.length).toBeGreaterThan(5);
    });

    test('every code has a plain message that hides the raw error', () => {
        // These details are written by Mollama itself and are shown: why a pool did not start, how much memory a model needs, why a rental ended, what stops an Arena plan.
        for (const code of ERROR_CODES.filter((one) => !['POOL_FAILED', 'POOL_STOPPED', 'NOT_ENOUGH_MEMORY', 'RENTAL_ENDED', 'ARENA_PLAN', 'ARENA_BUSY'].includes(one))) {
            const error = new OllamaError(code, 'raw internal text');
            expect(error.toJSON()).toEqual({ code, message: error.message, action: error.action });
            expect(JSON.stringify(error.toJSON())).not.toContain('raw internal text');
        }
    });

    test('an already mapped error is returned unchanged', () => {
        const original = new OllamaError('DISK_FULL');
        expect(mapOllamaError(original)).toBe(original);
    });
});

describe('Ollama client', () => {
    afterAll(() => resetOllamaClientFactory());

    test('status reports the version when Ollama answers', async () => {
        setOllamaClientFactory(simpleOllama());
        expect(await createOllamaClient('http://fake').status()).toEqual({ available: true, version: '9.9.9-test' });
    });

    test('status reports unavailable instead of throwing', async () => {
        setOllamaClientFactory(simpleOllama({ up: false }));
        expect(await createOllamaClient('http://fake').status()).toEqual({ available: false, version: null });
    });

    test('other calls throw a mapped error', async () => {
        setOllamaClientFactory(simpleOllama({ up: false }));
        await expect(createOllamaClient('http://fake').list()).rejects.toMatchObject({ code: 'OLLAMA_DOWN' });
    });
});

describe('Hardware reading', () => {
    test('parses one graphics card', () => {
        expect(parseNvidiaSmi('NVIDIA GeForce RTX 4060 Ti, 8188\r\n')).toEqual([
            { name: 'NVIDIA GeForce RTX 4060 Ti', memoryMb: 8188 }
        ]);
    });

    test('parses several graphics cards', () => {
        const cards = parseNvidiaSmi('NVIDIA RTX A6000, 49140\nNVIDIA GeForce RTX 3090, 24576\n');
        expect(cards).toHaveLength(2);
        expect(cards[1]).toEqual({ name: 'NVIDIA GeForce RTX 3090', memoryMb: 24576 });
    });

    test.each(['', null, undefined, 'not a csv line', 'Card, N/A', ', 8000'])('ignores unusable output %o', (text) => {
        expect(parseNvidiaSmi(text)).toEqual([]);
    });

    test('an Apple-chip Mac reports its built-in graphics with a share of system memory', () => {
        const [gpu] = appleGpus({ platform: 'darwin', arch: 'arm64', cpu: 'Apple M2 Pro', memoryMb: 32768 });
        expect(gpu.name).toBe('Apple M2 Pro built-in graphics');
        expect(gpu.memoryMb).toBe(21845);
        expect(appleGpus({ platform: 'darwin', arch: 'arm64', cpu: '', memoryMb: 8192 })[0].name).toBe('Apple chip built-in graphics');
    });

    test.each([
        ['an Intel Mac', { platform: 'darwin', arch: 'x64', cpu: 'Intel Core i7', memoryMb: 16384 }],
        ['a Windows computer', { platform: 'win32', arch: 'x64', cpu: 'AMD Ryzen 7', memoryMb: 32768 }],
        ['a Linux computer on an ARM chip', { platform: 'linux', arch: 'arm64', cpu: 'Cortex', memoryMb: 8192 }],
        ['a Mac with unknown memory', { platform: 'darwin', arch: 'arm64', cpu: 'Apple M1', memoryMb: 0 }]
    ])('%s gets no Apple graphics', (_label, machine) => {
        expect(appleGpus(machine)).toEqual([]);
    });

    test('Windows display adapters: an AMD card with its own memory counts, others do not', () => {
        const GB = 1024 * 1024 * 1024;
        const adapters = JSON.stringify([
            { DriverDesc: 'AMD Radeon RX 7800 XT', 'HardwareInformation.qwMemorySize': 16 * GB },
            { DriverDesc: 'AMD Radeon(TM) Graphics', 'HardwareInformation.qwMemorySize': 0.5 * GB },
            { DriverDesc: 'Intel(R) UHD Graphics 770', 'HardwareInformation.qwMemorySize': 1 * GB },
            { DriverDesc: 'NVIDIA GeForce RTX 4060', 'HardwareInformation.qwMemorySize': 8 * GB },
            { DriverDesc: 'Microsoft Basic Display Adapter' }
        ]);
        expect(parseDisplayAdapters(adapters)).toEqual([{ name: 'AMD Radeon RX 7800 XT', memoryMb: 16384 }]);
    });

    test('Windows display adapters: one adapter arrives as a single object, and bad output is ignored', () => {
        const one = JSON.stringify({ DriverDesc: 'Radeon RX 6600', 'HardwareInformation.qwMemorySize': 8 * 1024 * 1024 * 1024 });
        expect(parseDisplayAdapters(one)).toEqual([{ name: 'Radeon RX 6600', memoryMb: 8192 }]);
        for (const bad of ['', null, undefined, 'not json', '[1, 2]', '{"DriverDesc": 5}']) {
            expect(parseDisplayAdapters(bad)).toEqual([]);
        }
    });

    test('reads this machine without failing', async () => {
        const hardware = await detectHardware();
        expect(hardware.memoryMb).toBeGreaterThan(256);
        expect(hardware.cpuThreads).toBeGreaterThan(0);
        expect(typeof hardware.hostname).toBe('string');
        expect(Array.isArray(hardware.gpus)).toBe(true);
        expect(hardware.gpuMemoryMb).toBeGreaterThanOrEqual(0);
        expect(hardware.detectedAt).toBeInstanceOf(Date);
    });
});

describe('Device and settings validation', () => {
    const valid = (schema, value) => schema.validate(value).error === undefined;

    test('settings accept sensible values', () => {
        expect(valid(deviceSchemas.updateSettings, { ollamaBaseUrl: 'http://127.0.0.1:11434' })).toBe(true);
        expect(valid(deviceSchemas.updateSettings, { ollamaBaseUrl: '' })).toBe(true);
        expect(valid(deviceSchemas.updateSettings, { defaultModel: 'hf.co/unsloth/x:Q4_K_M' })).toBe(true);
        expect(valid(deviceSchemas.updateSettings, { maxConcurrentGenerations: 8, keepAliveMinutes: 0 })).toBe(true);
    });

    test.each([
        [{}],
        [{ ollamaBaseUrl: 'ftp://host' }],
        [{ ollamaBaseUrl: 'not a url' }],
        [{ defaultModel: 'bad name!' }],
        [{ maxConcurrentGenerations: 0 }],
        [{ maxConcurrentGenerations: 9 }],
        [{ keepAliveMinutes: -1 }],
        [{ unknownField: true }]
    ])('settings reject %o', (value) => {
        expect(valid(deviceSchemas.updateSettings, value)).toBe(false);
    });

    test.each([
        [{}],
        [{ name: '' }],
        [{ overrides: { memoryMb: 10 } }],
        [{ overrides: { gpuMemoryMb: -1 } }],
        [{ overrides: { somethingElse: 1 } }]
    ])('device edits reject %o', (value) => {
        expect(valid(deviceSchemas.updateDevice, value)).toBe(false);
    });
});

describe('Device, settings and setup endpoints', () => {
    let deviceId;

    beforeEach(() => {
        setOllamaClientFactory(simpleOllama());
    });

    describe('GET /api/v1/devices', () => {
        test('refuses a visitor who is not signed in', async () => {
            client.clearCookies();
            client.authenticatedAs = null;
            const response = await client.get('/api/v1/devices');
            expect(response.status).toBe(401);
        });

        test('shows this computer to a regular user, without manage rights', async () => {
            await testStartup.loginAsUser('user');
            const response = await client.get('/api/v1/devices');

            expect(response.status).toBe(200);
            expect(response.data.devices).toHaveLength(1);
            expect(response.data.permissions.manage).toBe(false);

            const [device] = response.data.devices;
            deviceId = device.id;
            expect(device.kind).toBe('local');
            expect(device.service).toBe('ai-base');
            expect(device.online).toBe(true);
            expect(device.hardware.memoryMb).toBeGreaterThan(256);
            expect(typeof device.hardware.hasGpu).toBe('boolean');
            expect(device.edited).toBe(false);
            expect(device.ollama).toEqual({ available: true, version: '9.9.9-test', modelCount: 2, chatCount: 2 });
        });

        test('gives manage rights to admin and owner', async () => {
            for (const role of ['admin', 'owner']) {
                await testStartup.loginAsUser(role);
                const response = await client.get('/api/v1/devices');
                expect(response.status).toBe(200);
                expect(response.data.permissions.manage).toBe(true);
            }
        });

        test('still answers when Ollama is not running', async () => {
            setOllamaClientFactory(simpleOllama({ up: false }));
            await testStartup.loginAsUser('user');
            const response = await client.get('/api/v1/devices');

            expect(response.status).toBe(200);
            expect(response.data.devices[0].ollama).toEqual({ available: false, version: null, modelCount: 0, chatCount: 0 });
        });

        test('models that only make embeddings are counted, but not as models that can chat', async () => {
            setOllamaClientFactory(simpleOllama({ models: [{ name: 'bge-large:335m', details: { family: 'bert' } }, { name: 'mxbai-embed-large:335m', details: { family: 'bert' } }] }));
            await testStartup.loginAsUser('user');
            const response = await client.get('/api/v1/devices');
            expect(response.data.devices[0].ollama).toMatchObject({ available: true, modelCount: 2, chatCount: 0 });

            setOllamaClientFactory(simpleOllama({ models: ['mxbai-embed-large:335m', 'nomic-embed-text:latest', 'small:1b'] }));
            const mixed = await client.get('/api/v1/devices');
            expect(mixed.data.devices[0].ollama).toMatchObject({ modelCount: 3, chatCount: 1 });
        });

        test('is never cached', async () => {
            await testStartup.loginAsUser('user');
            const response = await client.get('/api/v1/devices');
            expect(String(response.headers['cache-control'] || '')).toMatch(/no-store|no-cache/);
        });

        test('stores the device once, marked with the service', async () => {
            await client.get('/api/v1/devices');
            const stored = await Device.find({ kind: 'local' });
            expect(stored).toHaveLength(1);
            expect(stored[0].service).toBe('ai-base');
            expect(stored[0].hardware.memoryMb).toBeGreaterThan(256);
        });
    });

    describe('GET /api/v1/devices/:id', () => {
        test('returns the device', async () => {
            await testStartup.loginAsUser('user');
            const response = await client.get(`/api/v1/devices/${deviceId}`);
            expect(response.status).toBe(200);
            expect(response.data.device.id).toBe(deviceId);
        });

        test('rejects an id that is not a database id', async () => {
            await testStartup.loginAsUser('user');
            const response = await client.get('/api/v1/devices/not-an-id');
            expect(response.status).toBe(400);
        });

        test('answers 404 for an unknown device', async () => {
            await testStartup.loginAsUser('user');
            const response = await client.get('/api/v1/devices/64b7f0c2a1b2c3d4e5f60718');
            expect(response.status).toBe(404);
        });
    });

    describe('PUT /api/v1/devices/:id', () => {
        test('refuses a regular user', async () => {
            await testStartup.loginAsUser('user');
            const response = await client.put(`/api/v1/devices/${deviceId}`, { name: 'Renamed' });
            expect(response.status).toBe(403);
        });

        test('lets an admin rename the device and correct its hardware', async () => {
            await testStartup.loginAsUser('admin');
            const response = await client.put(`/api/v1/devices/${deviceId}`, {
                name: 'Studio PC',
                overrides: { memoryMb: 65536, gpuName: 'Test Card', gpuMemoryMb: 24576 }
            });

            expect(response.status).toBe(200);
            expect(response.data.device.name).toBe('Studio PC');
            expect(response.data.device.edited).toBe(true);
            expect(response.data.device.hardware).toMatchObject({
                memoryMb: 65536, gpuName: 'Test Card', gpuMemoryMb: 24576, hasGpu: true
            });
        });

        test('keeps the correction after a new detection', async () => {
            await testStartup.loginAsUser('admin');
            const response = await client.post(`/api/v1/devices/${deviceId}/detect`, {});
            expect(response.status).toBe(200);
            expect(response.data.device.hardware.gpuMemoryMb).toBe(24576);
            expect(response.data.device.detected.memoryMb).not.toBe(65536);
        });

        test('goes back to detected values when the correction is cleared', async () => {
            await testStartup.loginAsUser('admin');
            const response = await client.put(`/api/v1/devices/${deviceId}`, {
                overrides: { memoryMb: null, gpuName: '', gpuMemoryMb: null }
            });

            expect(response.status).toBe(200);
            expect(response.data.device.edited).toBe(false);
            expect(response.data.device.hardware.memoryMb).toBe(response.data.device.detected.memoryMb);
        });

        test('rejects values outside the allowed range', async () => {
            await testStartup.loginAsUser('admin');
            const response = await client.put(`/api/v1/devices/${deviceId}`, { overrides: { memoryMb: 10 } });
            expect(response.status).toBe(400);
        });

        test('rejects an empty change', async () => {
            await testStartup.loginAsUser('admin');
            const response = await client.put(`/api/v1/devices/${deviceId}`, {});
            expect(response.status).toBe(400);
        });
    });

    describe('POST /api/v1/devices/:id/detect', () => {
        test('refuses a regular user', async () => {
            await testStartup.loginAsUser('user');
            const response = await client.post(`/api/v1/devices/${deviceId}/detect`, {});
            expect(response.status).toBe(403);
        });
    });

    describe('Settings', () => {
        test('a regular user can read settings but not change them', async () => {
            await testStartup.loginAsUser('user');
            const read = await client.get('/api/v1/settings');
            expect(read.status).toBe(200);
            expect(read.data.permissions.manage).toBe(false);
            expect(read.data.settings.ollamaBaseUrl).toBe(process.env.OLLAMA_BASE_URL);
            expect(read.data.settings.ollamaBaseUrlIsDefault).toBe(true);
            expect(read.data.settings.maxConcurrentGenerations).toBe(1);

            const write = await client.put('/api/v1/settings', { keepAliveMinutes: 10 });
            expect(write.status).toBe(403);
        });

        test('an admin can change settings and they take effect at once', async () => {
            await testStartup.loginAsUser('admin');
            const response = await client.put('/api/v1/settings', {
                ollamaBaseUrl: 'http://192.168.50.10:11434',
                defaultModel: 'medium:7b',
                maxConcurrentGenerations: 2,
                keepAliveMinutes: 30
            });

            expect(response.status).toBe(200);
            expect(response.data.settings).toMatchObject({
                ollamaBaseUrl: 'http://192.168.50.10:11434',
                ollamaBaseUrlIsDefault: false,
                defaultModel: 'medium:7b',
                maxConcurrentGenerations: 2,
                keepAliveMinutes: 30
            });

            const read = await client.get('/api/v1/settings');
            expect(read.data.settings.ollamaBaseUrl).toBe('http://192.168.50.10:11434');
        });

        test('clearing the address goes back to the default', async () => {
            await testStartup.loginAsUser('admin');
            const response = await client.put('/api/v1/settings', { ollamaBaseUrl: '' });
            expect(response.status).toBe(200);
            expect(response.data.settings.ollamaBaseUrl).toBe(process.env.OLLAMA_BASE_URL);
            expect(response.data.settings.ollamaBaseUrlIsDefault).toBe(true);
        });

        test('rejects a bad address and out-of-range numbers', async () => {
            await testStartup.loginAsUser('admin');
            expect((await client.put('/api/v1/settings', { ollamaBaseUrl: 'ftp://host' })).status).toBe(400);
            expect((await client.put('/api/v1/settings', { maxConcurrentGenerations: 0 })).status).toBe(400);
            expect((await client.put('/api/v1/settings', {})).status).toBe(400);
        });

        test('keeps one settings record, marked with the service', async () => {
            const stored = await Setting.find({});
            expect(stored).toHaveLength(1);
            expect(stored[0].service).toBe('ai-base');
        });
    });

    describe('POST /api/v1/settings/test-connection', () => {
        test('refuses a regular user', async () => {
            await testStartup.loginAsUser('user');
            const response = await client.post('/api/v1/settings/test-connection', { ollamaBaseUrl: 'http://127.0.0.1:11434' });
            expect(response.status).toBe(403);
        });

        test('reports success with the version', async () => {
            await testStartup.loginAsUser('admin');
            const response = await client.post('/api/v1/settings/test-connection', { ollamaBaseUrl: 'http://127.0.0.1:11434' });
            expect(response.status).toBe(200);
            expect(response.data.ollama).toEqual({ available: true, version: '9.9.9-test' });
        });

        test('reports a plain error when nothing answers', async () => {
            setOllamaClientFactory(simpleOllama({ up: false }));
            await testStartup.loginAsUser('admin');
            const response = await client.post('/api/v1/settings/test-connection', { ollamaBaseUrl: 'http://127.0.0.1:11434' });
            expect(response.status).toBe(503);
            expect(response.data).toMatchObject({ success: false, code: 'OLLAMA_DOWN' });
            expect(response.data.action).toBeDefined();
        });

        test('does not save the address it tested', async () => {
            await testStartup.loginAsUser('admin');
            await client.post('/api/v1/settings/test-connection', { ollamaBaseUrl: 'http://10.9.8.7:11434' });
            const read = await client.get('/api/v1/settings');
            expect(read.data.settings.ollamaBaseUrl).not.toBe('http://10.9.8.7:11434');
        });

        test('rejects a missing or malformed address', async () => {
            await testStartup.loginAsUser('admin');
            expect((await client.post('/api/v1/settings/test-connection', {})).status).toBe(400);
            expect((await client.post('/api/v1/settings/test-connection', { ollamaBaseUrl: 'nope' })).status).toBe(400);
        });
    });

    describe('GET /api/v1/setup/status', () => {
        test('refuses a visitor who is not signed in', async () => {
            client.clearCookies();
            client.authenticatedAs = null;
            const response = await client.get('/api/v1/setup/status');
            expect(response.status).toBe(401);
        });

        test('reports every step as ready when Ollama has models', async () => {
            await testStartup.loginAsUser('user');
            const response = await client.get('/api/v1/setup/status');
            expect(response.status).toBe(200);
            expect(response.data.steps).toEqual({ ollama: true, device: true, model: true });
            expect(response.data.ollama.version).toBe('9.9.9-test');
        });

        test('reports no model yet when Ollama is empty', async () => {
            setOllamaClientFactory(simpleOllama({ models: [] }));
            await testStartup.loginAsUser('user');
            const response = await client.get('/api/v1/setup/status');
            expect(response.data.steps).toEqual({ ollama: true, device: true, model: false });
        });

        test('explains in plain words when Ollama is not running', async () => {
            setOllamaClientFactory(simpleOllama({ up: false }));
            await testStartup.loginAsUser('user');
            const response = await client.get('/api/v1/setup/status');

            expect(response.status).toBe(200);
            expect(response.data.steps.ollama).toBe(false);
            expect(response.data.ollama).toMatchObject({ available: false, code: 'OLLAMA_DOWN' });
            expect(response.data.ollama.message).toMatch(/not running/i);
            expect(response.data.ollama.action).toBeDefined();
        });
    });
});

// Sample models for the fit and ranking tests. The app itself reads the live list from ollama.com.
const catalogue = [
    {"tag":"llama3.2:3b","name":"Llama 3.2 3B","description":"Small and quick. Good for short questions, rewording and simple summaries.","goodFor":["chat","writing"],"parameters":3.2,"sizeMb":2000,"moe":false,"capabilities":["tools"]},
    {"tag":"phi4-mini:3.8b","name":"Phi-4 Mini","description":"A compact model that reasons well for its size. Good for quick answers on modest hardware.","goodFor":["chat","reasoning"],"parameters":3.8,"sizeMb":2500,"moe":false,"capabilities":["tools"]},
    {"tag":"gemma3:4b","name":"Gemma 3 4B","description":"A small general model with a friendly writing style. Good for drafting and everyday chat.","goodFor":["chat","writing"],"parameters":4.3,"sizeMb":3300,"moe":false,"capabilities":["vision"]},
    {"tag":"mistral:7b","name":"Mistral 7B","description":"A dependable all-rounder for chat, summaries and short documents.","goodFor":["chat","writing"],"parameters":7.2,"sizeMb":4400,"moe":false,"capabilities":["tools"]},
    {"tag":"qwen2.5-coder:7b","name":"Qwen 2.5 Coder 7B","description":"Tuned for programming. Good for explaining, writing and fixing code.","goodFor":["code"],"parameters":7.6,"sizeMb":4700,"moe":false,"capabilities":["tools"]},
    {"tag":"llama3.1:8b","name":"Llama 3.1 8B","description":"A well-rounded everyday assistant that can also use tools, so it suits simple agents.","goodFor":["chat","writing"],"parameters":8,"sizeMb":4900,"moe":false,"capabilities":["tools"]},
    {"tag":"deepseek-r1:8b","name":"DeepSeek R1 8B","description":"Thinks step by step before answering. Good for problems that need working out.","goodFor":["reasoning"],"parameters":8.2,"sizeMb":5200,"moe":false,"capabilities":["thinking"]},
    {"tag":"gemma3:12b","name":"Gemma 3 12B","description":"A stronger writer than the small models. Good for longer drafts and careful rewording.","goodFor":["chat","writing"],"parameters":12.2,"sizeMb":8100,"moe":false,"capabilities":["vision"]},
    {"tag":"qwen2.5:14b","name":"Qwen 2.5 14B","description":"A capable general model for documents, analysis and tool use.","goodFor":["chat","writing","reasoning"],"parameters":14.8,"sizeMb":9000,"moe":false,"capabilities":["tools"]},
    {"tag":"phi4:14b","name":"Phi-4 14B","description":"Careful and precise. Good for analysis, structured answers and checking work.","goodFor":["reasoning","writing"],"parameters":14.7,"sizeMb":9100,"moe":false,"capabilities":[]},
    {"tag":"deepseek-r1:14b","name":"DeepSeek R1 14B","description":"Step-by-step reasoning with more depth than the 8B version.","goodFor":["reasoning"],"parameters":14.8,"sizeMb":9000,"moe":false,"capabilities":["thinking"]},
    {"tag":"gpt-oss:20b","name":"GPT-OSS 20B","description":"A strong general model that reasons and uses tools. Only part of it is active at a time, so it runs on less graphics memory than its size suggests.","goodFor":["chat","reasoning","writing"],"parameters":20.9,"sizeMb":14000,"moe":true,"capabilities":["tools","thinking"]},
    {"tag":"gemma3:27b","name":"Gemma 3 27B","description":"The largest Gemma. Good for long-form writing and detailed answers on a large graphics card.","goodFor":["chat","writing"],"parameters":27.4,"sizeMb":17000,"moe":false,"capabilities":["vision"]},
    {"tag":"qwen3:30b","name":"Qwen 3 30B","description":"A large general model that thinks before answering and uses tools. Only part of it is active at a time, so system memory can carry most of it.","goodFor":["chat","reasoning","writing"],"parameters":30.5,"sizeMb":19000,"moe":true,"capabilities":["tools","thinking"]},
    {"tag":"qwen3-coder:30b","name":"Qwen 3 Coder 30B","description":"A large programming model for bigger coding tasks and agents. Only part of it is active at a time, so system memory can carry most of it.","goodFor":["code"],"parameters":30.5,"sizeMb":19000,"moe":true,"capabilities":["tools"]},
    {"tag":"qwen2.5-coder:32b","name":"Qwen 2.5 Coder 32B","description":"A top programming model for a 24 GB graphics card.","goodFor":["code"],"parameters":32.8,"sizeMb":20000,"moe":false,"capabilities":["tools"]},
    {"tag":"llama3.3:70b","name":"Llama 3.3 70B","description":"A very large general model for workstations with a lot of graphics memory.","goodFor":["chat","writing","reasoning"],"parameters":70.6,"sizeMb":43000,"moe":false,"capabilities":["tools"]}
];

// Stands in for ollama.com: a search page built from the sample models, and a tags page with each size on disk.
const library = { down: false, empty: false, asked: [], marked: [] };
const libraryNames = () => [...new Set(catalogue.map((model) => model.tag.split(':')[0]))];
const fakeLibrary = async (address, options = {}) => {
    const url = new URL(address);
    library.asked.push(url.pathname + url.search);
    if (options.headers?.['HX-Request']) library.marked.push(url.pathname + url.search);
    if (library.down) throw new TypeError('fetch failed');
    const page = (html) => ({ ok: true, status: 200, text: async () => html });
    const tags = url.pathname.match(/^\/library\/([^/]+)\/tags$/);
    if (tags) {
        return page(catalogue.filter((model) => model.tag.startsWith(`${tags[1]}:`)).map((model) => `<a href="/library/${model.tag}"><span>${model.tag}</span><span>abc123 • ${model.sizeMb}MB • 128K context window</span></a>`).join(''));
    }
    if (library.empty) return page('<html><body>Nothing here</body></html>');
    const wanted = (url.searchParams.get('q') || '').toLowerCase();
    const second = url.searchParams.get('page') === '2' && Boolean(options.headers?.['HX-Request']);
    if (Number(url.searchParams.get('page')) > 2) return page('<ul></ul>');
    const names = libraryNames().filter((name) => name.includes(wanted)).filter((name, index) => (wanted ? true : second ? index >= 8 : index < 8));
    const cloud = !second && 'kimi-k3'.includes(wanted) ? '<li><a href="/library/kimi-k3"><h2><span>kimi-k3</span></h2><span>tools</span><span>cloud</span><p>Runs on the maker\'s servers.</p></a></li>' : '';
    const items = names.map((name) => {
        const sizes = catalogue.filter((model) => model.tag.startsWith(`${name}:`));
        return `<li><a href="/library/${name}" class="group"><h2 title="${name}"><span>${name}</span></h2><span title="Updated October 1, 2026">1mo</span>${sizes[0].capabilities.map((ability) => `<span class="a">${ability}</span>`).join('')}${sizes.map((model) => `<span class="s">${model.tag.split(':')[1]}</span>`).join('')}<p class="d">${sizes[0].description}${sizes[0].moe ? ' A mixture of experts model.' : ''}</p><span title="1,234,567 downloads"><span>1.2M</span></span></a></li>`;
    });
    return page(`<ul>${cloud}${items.join('')}</ul>${!wanted && !second ? '<div hx-get="/search?page=2"></div>' : ''}`);
};
setLibraryFetch(fakeLibrary);
const entry = (tag) => catalogue.find((model) => model.tag === tag);

const notFound = (name) => Object.assign(new Error(`model '${name}' not found`), { error: `model '${name}' not found`, status_code: 404 });
const refused = () => Object.assign(new TypeError('fetch failed'), { cause: { code: 'ECONNREFUSED' } });

const installed = (name, sizeMb = 100) => ({
    name,
    size: sizeMb * MB,
    modified_at: '2026-11-01T10:00:00Z',
    details: { family: 'testfam', parameter_size: '7.6B', quantization_level: 'Q4_K_M' }
});

const state = {};
const resetState = () => {
    setWordRoom(null);
    forgetWordy();
    Object.assign(state, {
        up: true,
        models: [installed('qwen2.5-coder:7b', 4700), installed('custom-thing:latest', 50)],
        running: [],
        unloaded: [],
        created: [],
        pullSizeMb: 10,
        pullFailsMidway: false,
        hold: null,
        stall: false,
        silent: false,
        chatReply: 'A short answer',
        chatCalls: [],
        guidesSeen: 0,
        valuesSeen: 0,
        toolPlan: [],
        toolsAsText: false,
        plan: { searches: [] },
        planCalls: [],
        planAborted: 0,
        searchRequests: [],
        reviews: [],
        reviewCalls: [],
        freshResults: false,
        enginesLimited: false,
        junkResults: false,
        planHold: false,
        searches: [],
        fetches: [],
        searchFails: false,
        searchStatus: null,
        searchUrls: [],
        searchGuides: 0,
        noTools: false,
        chatAborted: 0,
        chatHold: false,
        chatError: null,
        chatErrors: [],
        template: null,
        say: [],
        saidPieces: 0,
        saidStopped: 0,
        streamErrors: [],
        chatFailsMidway: false,
        thinkingModel: false,
        contextLength: 32768,
        filesDown: false
    });
};

const fakeChat = (request) => {
    let aborted = false;
    let wake = () => {};
    const check = () => {
        if (aborted) throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
    };
    const pause = (ms) => new Promise((resolve) => {
        wake = resolve;
        setTimeout(resolve, ms);
    });
    // A test may line up several replies, given one after another; otherwise every reply is the same.
    const words = (state.answerFor?.(request) ?? (state.replyPlan?.length > 0 ? state.replyPlan.shift() : state.chatReply)).split(' ');

    return {
        abort() {
            if (!aborted) state.chatAborted += 1;
            aborted = true;
            wake();
        },
        async *[Symbol.asyncIterator]() {
            if (request.think) yield { message: { role: 'assistant', content: '', thinking: 'Let me consider this.' } };
            while (state.holdBeforeWords) {
                await pause(10);
                check();
            }
            // A test may make replies break off partway with what Ollama said, one after another; an empty entry is a reply that does not break.
            const broken = state.streamErrors?.length > 0 ? state.streamErrors.shift() : null;
            for (let index = 0; index < words.length; index++) {
                if (broken && index === 1) throw Object.assign(new Error(broken), { error: broken });
                await pause(2);
                check();
                yield { message: { role: 'assistant', content: index < words.length - 1 ? `${words[index]} ` : words[index] } };
                if (state.chatFailsMidway) throw refused();
                while (state.chatHold) {
                    await pause(10);
                    check();
                }
            }
            yield {
                message: { role: 'assistant', content: '' },
                done: true,
                // A test may say how replies end, one after another: "length" is a model that ran out of room.
                ...(state.endings?.length > 0 ? { done_reason: state.endings.shift() } : {}),
                eval_count: words.length,
                prompt_eval_count: state.promptCount || 20,
                total_duration: 2e9,
                eval_duration: 1e9
            };
        }
    };
};

const fakePull = (model) => {
    let aborted = false;
    let wake = () => {};
    const total = state.pullSizeMb * MB;
    const check = () => {
        if (aborted) throw Object.assign(new Error('The operation was aborted'), { name: 'AbortError' });
    };
    const pause = (ms) => new Promise((resolve) => {
        wake = resolve;
        setTimeout(resolve, ms);
    });

    return {
        abort() {
            aborted = true;
            wake();
        },
        async *[Symbol.asyncIterator]() {
            yield { status: 'pulling manifest' };
            while (state.silent) {
                await pause(20);
                check();
            }
            await pause(5);
            check();
            yield { status: 'pulling layer', digest: 'sha256:one', total, completed: total / 2 };
            if (state.pullFailsMidway) throw new Error('unexpected EOF');
            while (state.stall) {
                await pause(20);
                check();
                yield { status: 'pulling layer', digest: 'sha256:one', total, completed: total / 2 };
            }
            while (state.hold) {
                await pause(20);
                check();
            }
            await pause(5);
            check();
            yield { status: 'pulling layer', digest: 'sha256:one', total, completed: total };
            yield { status: 'success' };
            if (!state.models.some((existing) => existing.name === model)) {
                state.models.push(installed(model, state.pullSizeMb));
            }
        }
    };
};

const EVERY_CHAT_TOOLS = ['open_component', 'find_skill', 'ask_user', 'save_note', 'compress_context', 'list_my_files', 'read_my_file', 'save_to_files', 'date_time', 'calculator', 'read_web_page'];
const DEFAULT_SKILL_NAMES = SKILLS.filter((skill) => DEFAULT_LIBRARY_SKILLS[skill.id]).map((skill) => skill.name);
const fakeOllama = (host, signal) => ({
    version: async () => {
        if (!state.up) throw refused();
        return { version: '9.9.9-test' };
    },
    list: async () => {
        if (!state.up) throw refused();
        return { models: state.models };
    },
    ps: async () => {
        if (!state.up) throw refused();
        return { models: state.running };
    },
    show: async ({ model }) => {
        if (!state.models.some((existing) => existing.name === model)) throw notFound(model);
        return {
            modelfile: `FROM ${model}`,
            parameters: 'temperature 0.7',
            template: state.template || '{{ .Prompt }}',
            capabilities: [...(state.noTools ? ['completion'] : state.thinkingModel ? ['completion', 'tools', 'thinking'] : ['completion', 'tools']), ...(state.vision ? ['vision'] : [])],
            model_info: { 'testfam.context_length': state.contextLength },
            details: { family: 'testfam' }
        };
    },
    delete: async ({ model }) => {
        const before = state.models.length;
        state.models = state.models.filter((existing) => existing.name !== model);
        if (state.models.length === before) throw notFound(model);
        return { status: 'success' };
    },
    create: async (request) => {
        state.created.push(request);
        state.models.push(installed(`${request.model}:latest`, 1));
        return { status: 'success' };
    },
    generate: async ({ model, keep_alive, options }) => {
        if (!state.models.some((existing) => existing.name === model)) throw notFound(model);
        state.unloaded.push(options ? { model, keep_alive, num_ctx: options.num_ctx } : { model, keep_alive });
        return { done: true };
    },
    chat: async (request) => {
        if (!state.up) throw refused();
        if (!state.models.some((existing) => existing.name === request.model)) throw notFound(request.model);
        // Folding a long chat's memory runs in the background after a reply; it is kept apart from the chat's own calls.
        if (request.stream === false && String(request.messages?.[0]?.content || '').startsWith('Rewrite the memory')) {
            (state.memoryCalls ||= []).push(request);
            return { message: { role: 'assistant', content: state.memoryReply || '- The user asked about ducks.' }, done: true };
        }
        const lead = request.messages[0];
        // The default skill, the date line and the skill's reminder are taken off, so a test sees only what a chat adds.
        if (lead?.role === 'system') {
            let own = lead.content;
            if (own.startsWith(COMPONENT_GUIDE)) {
                state.guidesSeen += 1;
                own = own.slice(COMPONENT_GUIDE.length).replace(/^\n\n/, '');
            }
            if (own.startsWith(COMPONENT_VALUES_PAGE)) {
                state.valuesSeen += 1;
                own = own.slice(COMPONENT_VALUES_PAGE.length).replace(/^\n\n/, '');
            }
            if (own.startsWith(SKILL_MAP)) {
                state.mapsSeen = (state.mapsSeen || 0) + 1;
                own = own.slice(SKILL_MAP.length).replace(/^\n\n/, '');
            }
            if (own.endsWith(CLOSING_GUIDE)) own = own.slice(0, own.length - CLOSING_GUIDE.length).replace(/\n\n$/, '');
            own = own.split('\n\n').filter((part) => part !== todayLine()).join('\n\n');
            request = { ...request, messages: own ? [{ role: 'system', content: own }, ...request.messages.slice(1)] : request.messages.slice(1) };
        }
        // The search of the skill library and the built-in tools are offered with every chat; like the default skill
        // they are taken off here, so a test sees only the tools a chat adds. What was really offered is kept in
        // state.toolsSeen.
        const offered = request.tools || null;
        (state.toolsSeen ||= []).push(offered);
        // A skill that is on by default for models that can use tools is listed in every such chat; a list of nothing
        // but those is taken off too.
        // The skill map's worked examples are offered with every chat too, as files of a skill that is always on.
        const everyChat = (tool) => EVERY_CHAT_TOOLS.includes(tool.function?.name)
            || (tool.function?.name === 'open_skill' && tool.function.parameters.properties.skill.enum.every((name) => DEFAULT_SKILL_NAMES.includes(name)))
            || (tool.function?.name === 'open_skill_file' && tool.function.parameters.properties.skill.enum.every((id) => id === 'skill-map'));
        if (offered?.some(everyChat)) {
            const rest = offered.filter((tool) => !everyChat(tool));
            request = { ...request, tools: rest.length > 0 ? rest : undefined };
        }
        state.chatCalls.push(request);
        // A model still loading: Ollama has not answered, so only the request's own signal can end it.
        while (state.loadHold && !signal?.aborted) await new Promise((resolve) => setTimeout(resolve, 10));
        if (state.loadHold && signal?.aborted) {
            state.loadAborted += 1;
            throw Object.assign(new Error('This operation was aborted'), { name: 'AbortError' });
        }
        if (state.chatError) throw Object.assign(new Error(state.chatError), { error: state.chatError });
        if (state.say.length > 0 && request.stream !== false) {
            const { text, ended = 'stop', tokens = 3 } = state.say.shift();
            return {
                abort() { state.saidStopped += 1; },
                async *[Symbol.asyncIterator]() {
                    for (const piece of [].concat(text)) {
                        state.saidPieces += 1;
                        yield { message: { role: 'assistant', content: piece } };
                    }
                    yield { message: { role: 'assistant', content: '' }, done: true, done_reason: ended, eval_count: tokens, prompt_eval_count: 20, total_duration: 2e8, eval_duration: 1e8 };
                }
            };
        }
        const wrong = state.chatErrors.shift();
        if (wrong) throw Object.assign(new Error(wrong), { error: wrong });
        if (request.format) {
            const answer = (content) => {
                const result = { message: { role: 'assistant', content }, done: true };
                if (request.stream === false) return result;
                let aborted = false;
                return {
                    abort() {
                        aborted = true;
                        state.planAborted += 1;
                    },
                    async *[Symbol.asyncIterator]() {
                        while (state.planHold && !aborted) await new Promise((resolve) => setTimeout(resolve, 10));
                        if (aborted) throw Object.assign(new Error('aborted'), { name: 'AbortError' });
                        yield result;
                    }
                };
            };
            state.chatCalls.pop();
            if (request.format.properties?.enough) {
                state.reviewCalls.push(request);
                const review = state.reviews.shift() ?? { enough: true, searches: [], pages: [] };
                return answer(typeof review === 'string' ? review : JSON.stringify(review));
            }
            state.planCalls.push(request);
            return answer(typeof state.plan === 'string' ? state.plan : JSON.stringify(state.plan));
        }
        if (request.stream === false) return { message: { role: 'assistant', content: state.chatReply }, done: true };
        // A call the model was cut off in the middle of, as the online client reports it; or words written before calls.
        if (offered && (state.toolPlan[0]?.cut || typeof state.toolPlan[0]?.said === 'string' || state.toolPlan[0]?.thought)) {
            const { cut, calls = [], ended = cut ? 'length' : 'stop', said = '', thought = '' } = state.toolPlan.shift();
            return {
                abort() {},
                async *[Symbol.asyncIterator]() {
                    if (thought) yield { message: { role: 'assistant', content: '', thinking: thought } };
                    if (said) yield { message: { role: 'assistant', content: said } };
                    if (calls.length > 0) yield { message: { tool_calls: calls.map(([name, args]) => ({ function: { name, arguments: args } })) } };
                    if (cut) yield { message: { tool_cut: cut } };
                    yield { message: { role: 'assistant', content: '' }, done: true, done_reason: ended, eval_count: 3, prompt_eval_count: 20, total_duration: 2e8, eval_duration: 1e8 };
                }
            };
        }
        if (offered && state.toolPlan.length > 0) {
            const calls = state.toolPlan.shift().map(([name, args]) => ({ function: { name, arguments: args } }));
            if (state.toolsAsText) {
                const text = calls.map((call) => JSON.stringify({ name: call.function.name, arguments: call.function.arguments })).join('\n');
                return {
                    abort() {},
                    async *[Symbol.asyncIterator]() {
                        yield { message: { role: 'assistant', content: text.slice(0, 20) } };
                        yield { message: { role: 'assistant', content: text.slice(20) } };
                        yield { message: { role: 'assistant', content: '' }, done: true, eval_count: 3, prompt_eval_count: 20, total_duration: 2e8, eval_duration: 1e8 };
                    }
                };
            }
            return {
                abort() {},
                async *[Symbol.asyncIterator]() {
                    yield { message: { role: 'assistant', content: '', tool_calls: calls } };
                    yield { message: { role: 'assistant', content: '' }, done: true, eval_count: 3, prompt_eval_count: 20, total_duration: 2e8, eval_duration: 1e8 };
                }
            };
        }
        return fakeChat(request);
    },
    pull: async ({ model }) => {
        if (!state.up) throw refused();
        if (model.startsWith('nosuch')) {
            throw Object.assign(new Error('pull model manifest: file does not exist'), { error: 'pull model manifest: file does not exist' });
        }
        return fakePull(model);
    }
});

describe('Fit rules', () => {
    const laptop = { memoryMb: 32768, gpuMemoryMb: 8192 };
    const workstation = { memoryMb: 65536, gpuMemoryMb: 24576 };
    const noCard = { memoryMb: 16384, gpuMemoryMb: 0 };

    test('a fit says where the model sits once it runs and what each memory has left', () => {
        const small = { sizeMb: 4000, parameters: 7 };
        const middle = { sizeMb: 15000, parameters: 24 };
        // All on the graphics card: system memory is untouched.
        expect(fitModel(small, laptop)).toMatchObject({ memoryNeededMb: 5200, place: { gpuMb: 5200, ramMb: 0, gpuLeftMb: 8192 - 5200, ramLeftMb: 32768 } });
        // Past the graphics card less its headroom, the rest sits in system memory.
        expect(fitModel(middle, laptop).place).toEqual({ gpuMb: 6656, ramMb: 17300 - 6656, gpuLeftMb: 1536, ramLeftMb: 32768 - (17300 - 6656) });
        // No graphics card: all of it in system memory. A chip that shares its memory gives all of it from that one memory.
        expect(fitModel(small, noCard).place).toEqual({ gpuMb: 0, ramMb: 5200, gpuLeftMb: null, ramLeftMb: 16384 - 5200 });
        expect(fitModel(small, { memoryMb: 18432, gpuMemoryMb: 12288, gpuShared: true }).place).toEqual({ gpuMb: 5200, ramMb: 0, gpuLeftMb: 12288 - 5200, ramLeftMb: 18432 - 5200 });
        expect(fitModel({ sizeMb: 60000, parameters: 70 }, laptop).place).toBeNull();
        // Pooled: what the computers lend first, the rest in the primary computer's system memory.
        const large = { sizeMb: 19000, parameters: 32 };
        expect(fitPool(large, [{ ...laptop, runs: true }, laptop]).place).toEqual({ gpuMb: 6656 * 2, ramMb: 21700 - 6656 * 2, gpuLeftMb: 8192 * 2 - 6656 * 2, ramLeftMb: 32768 - (21700 - 6656 * 2) });
        expect(fitPool(small, [{ ...laptop, runs: true }, laptop]).place).toEqual({ gpuMb: 5200, ramMb: 0, gpuLeftMb: 8192 * 2 - 5200, ramLeftMb: 32768 });
        expect(fitPool({ sizeMb: 60000, parameters: 70 }, [laptop, laptop]).place).toBeNull();
    });

    test('a model too large for one computer fits several pooled when what they can give together is enough', () => {
        // Each gives its graphics memory less the headroom, or with no graphics card its system memory less the reserve.
        expect(poolShareMb(laptop)).toBe(8192 - 1536);
        expect(poolShareMb(noCard)).toBe(16384 - 4096);
        const big = { sizeMb: 15000, parameters: 24 };
        expect(fitModel(big, noCard).fits).toBe(false);
        expect(fitPool(big, [noCard, noCard])).toMatchObject({ fits: true, memoryMb: 12288 * 2, memoryNeededMb: memoryNeededMb(big) });
        // The computer that runs the model also gives its system memory for layers that do not fit graphics memory.
        expect(fitPool(big, [laptop, laptop])).toMatchObject({ fits: true, memoryMb: 6656 * 2 + (32768 - 4096) });
        expect(fitPool({ sizeMb: 60000, parameters: 70 }, [laptop, laptop]).fits).toBe(false);
        // Only the computer chosen to run the model adds system memory: a Mac (its memory is its graphics) running a 20 GB
        // model with a laptop lending has too little, and the laptop running it has enough.
        const mac = { memoryMb: 18432, gpuMemoryMb: 12288, gpuShared: true };
        const r1 = { sizeMb: 19000, parameters: 32 };
        expect(fitPool(r1, [{ ...mac, runs: true }, laptop])).toMatchObject({ fits: false, memoryMb: (12288 - 1536) + 6656 });
        expect(fitPool(r1, [mac, { ...laptop, runs: true }])).toMatchObject({ fits: true, memoryMb: (12288 - 1536) + 6656 + (32768 - 4096) });
        // One computer is not a pool, and a model that only runs online is never pooled.
        expect(fitPool(big, [workstation])).toBeNull();
        expect(fitPool({ ...big, cloudOnly: true }, [laptop, noCard])).toBeNull();
    });

    test('a pooled model fills the fastest device first', () => {
        const mac = { memoryMb: 18432, gpuMemoryMb: 12288, gpuShared: true };
        const pc = { memoryMb: 32768, gpuMemoryMb: 8192 };
        // Order is llama.cpp's: the lending Mac first, then the main computer's graphics card, which is faster and fills first.
        expect(splitBySpeed([mac, pc], 15000)).toEqual([8.1, 6.5]);
        // A model too big for both together is split by what each can give.
        expect(splitBySpeed([mac, pc], 40000)).toEqual([10.5, 6.5]);
        // What is sent to the main computer: the split while the model fits the graphics memory, and none past it, so
        // llama.cpp's --fit can put the rest in the main computer's system memory.
        expect(poolSplit([mac, pc], 15000)).toEqual([8.1, 6.5]);
        expect(poolSplit([mac, pc], 40000)).toEqual([]);
        expect(poolSplit([mac, pc], 0)).toEqual([]);
    });

    test('8 GB of graphics memory runs 7 to 9B models fully on the GPU', () => {
        for (const tag of ['mistral:7b', 'qwen2.5-coder:7b', 'llama3.1:8b']) {
            expect(fitModel(entry(tag), laptop).verdict).toBe('gpu');
        }
    });

    test('8 GB plus 32 GB of system memory runs a 30B mixture-of-experts model with CPU help', () => {
        const fit = fitModel(entry('qwen3-coder:30b'), laptop);
        expect(fit.verdict).toBe('mixed');
        expect(fit.label).toBe(VERDICTS.mixed);
        expect(fit.tokensPerSecond[0]).toBeGreaterThanOrEqual(15);
    });

    test('a 70B model is too large for that machine', () => {
        const fit = fitModel(entry('llama3.3:70b'), laptop);
        expect(fit.verdict).toBe('too_large');
        expect(fit.fits).toBe(false);
        expect(fit.tokensPerSecond).toBeNull();
    });

    test('24 GB of graphics memory runs a 32B model fully on the GPU', () => {
        expect(fitModel(entry('qwen2.5-coder:32b'), workstation).verdict).toBe('gpu');
    });

    test('a machine without a graphics card runs small models on the processor', () => {
        expect(fitModel(entry('llama3.2:3b'), noCard).verdict).toBe('cpu');
        expect(fitModel(entry('qwen3:30b'), noCard).verdict).toBe('too_large');
    });

    test('headroom is kept for desktop apps', () => {
        const model = { sizeMb: 5000, parameters: 8, moe: false, goodFor: ['chat'] };
        const needed = memoryNeededMb(model);
        expect(fitModel(model, { memoryMb: 0, gpuMemoryMb: needed + 1536 }).verdict).toBe('gpu');
        expect(fitModel(model, { memoryMb: 0, gpuMemoryMb: needed + 1535 }).verdict).toBe('too_large');
    });

    test('what is free right now is judged the same way as the whole computer', () => {
        const pc = { memoryMb: 32768, gpuMemoryMb: 8192 };
        expect(freeHardware(pc, null)).toBe(pc);
        expect(freeHardware(pc, { freeMb: null, gpuFreeMb: 4000 })).toBe(pc);
        // Plenty free never makes a computer larger than it is.
        expect(freeHardware(pc, { freeMb: 90000, gpuFreeMb: 90000 })).toEqual(pc);
        expect(freeHardware(pc, { freeMb: 10240, gpuFreeMb: 3000 })).toEqual({ memoryMb: 10240 - 2048 + 4096, gpuMemoryMb: 3000 + 1536 });
        expect(freeHardware(pc, { freeMb: 10240 }).gpuMemoryMb).toBe(8192);
        expect(freeHardware(pc, { freeMb: 10240, gpuFreeMb: 0 }).gpuMemoryMb).toBe(1536);
        // An Apple chip's free memory is counted once, for its graphics and the rest together.
        const mac = { memoryMb: 18432, gpuMemoryMb: 12288, gpuShared: true };
        const now = freeHardware(mac, { freeMb: 8048 });
        expect(fitModel({ sizeMb: (6000 - 800) / 1.1, parameters: 0 }, now).fits).toBe(true);
        expect(fitModel({ sizeMb: (6100 - 800) / 1.1, parameters: 0 }, now).fits).toBe(false);
        expect(freeHardware(mac, { freeMb: 90000 })).toEqual(mac);
    });

    test('missing or odd hardware never throws', () => {
        for (const hardware of [undefined, null, {}, { memoryMb: 'abc', gpuMemoryMb: -5 }]) {
            expect(fitModel(entry('llama3.2:3b'), hardware).verdict).toBe('too_large');
        }
    });

    test('three different models are recommended first', () => {
        const ranked = rankCatalogue(catalogue, laptop);
        expect(ranked.slice(0, 3).map((model) => model.pick)).toEqual(['fast', 'balanced', 'best']);
        expect(new Set(ranked.slice(0, 3).map((model) => model.tag)).size).toBe(3);
        expect([null, 'code', 'reasoning']).toContain(ranked[3].pick);
        expect(new Set(ranked.slice(0, 4).map((model) => model.tag)).size).toBe(4);
        expect(ranked.slice(4).every((model) => model.pick === null)).toBe(true);
        expect(ranked.find((model) => model.pick === 'best').fit.fits).toBe(true);
        for (const model of ranked.filter((entry) => entry.pick)) {
            expect(model.pickLabel.length).toBeGreaterThan(3);
            expect(model.pickWhy).toMatch(/\d+(\.\d)? GB/);
            expect(model.pickWhy).toMatch(/tokens a second|speed unknown/);
        }
        const fastest = ranked.find((model) => model.pick === 'fast');
        const capable = ranked.filter((model) => model.parameters >= 1 && ['gpu', 'cpu'].includes(model.fit.verdict));
        if (capable.length > 0) expect(fastest.parameters).toBeGreaterThanOrEqual(1);
    });

    test('a very small machine gets no recommendation instead of a wrong one', () => {
        const ranked = rankCatalogue(catalogue, { memoryMb: 4096, gpuMemoryMb: 0 });
        expect(ranked.some((model) => model.pick)).toBe(false);
        expect(ranked).toHaveLength(catalogue.length);
    });

    test('the catalogue covers every size tier with complete entries', () => {
        expect(catalogue.length).toBeGreaterThanOrEqual(12);
        const sizes = catalogue.map((model) => model.parameters);
        expect(sizes.some((size) => size <= 4.5)).toBe(true);
        expect(sizes.some((size) => size > 4.5 && size <= 9)).toBe(true);
        expect(sizes.some((size) => size > 9 && size <= 15)).toBe(true);
        expect(catalogue.some((model) => model.moe && model.parameters >= 30)).toBe(true);
        expect(sizes.some((size) => size >= 70)).toBe(true);
        for (const model of catalogue) {
            expect(modelSchemas.named.validate({ name: model.tag }).error).toBeUndefined();
            expect(model.name && model.description).toBeTruthy();
            expect(model.goodFor.length).toBeGreaterThan(0);
            expect(model.sizeMb).toBeGreaterThan(0);
            expect(Array.isArray(model.capabilities)).toBe(true);
        }
        expect(new Set(catalogue.map((model) => model.tag)).size).toBe(catalogue.length);
    });
});

describe('Model validation', () => {
    const valid = (schema, value) => schema.validate(value).error === undefined;

    test.each(['llama3.1:8b', 'hf.co/unsloth/x:Q4_K_M', 'a'])('accepts the model name %s', (name) => {
        expect(valid(modelSchemas.named, { name })).toBe(true);
    });

    test.each(['', 'bad name', 'semi;colon', 'x'.repeat(201), 'quote"'])('rejects the model name %o', (name) => {
        expect(valid(modelSchemas.named, { name })).toBe(false);
    });

    test('personal models need a simple name, a display name and a base', () => {
        expect(valid(modelSchemas.create, { name: 'careful-reviewer', displayName: 'Careful reviewer', from: 'llama3.1:8b' })).toBe(true);
        expect(valid(modelSchemas.create, { name: 'Careful', displayName: 'x', from: 'llama3.1:8b' })).toBe(false);
        expect(valid(modelSchemas.create, { name: 'has/slash', displayName: 'x', from: 'llama3.1:8b' })).toBe(false);
        expect(valid(modelSchemas.create, { name: 'ok', displayName: 'x' })).toBe(false);
        expect(valid(modelSchemas.create, { name: 'ok', displayName: 'x', from: 'a', system: 'y'.repeat(20001) })).toBe(false);
        expect(valid(modelSchemas.create, { name: 'ok', displayName: 'x', from: 'a', parameters: { temperature: 0.2, stop: 'END', raw: true } })).toBe(true);
        expect(valid(modelSchemas.create, { name: 'ok', displayName: 'x', from: 'a', parameters: { nested: { no: 1 } } })).toBe(false);
    });
});

describe('Model endpoints', () => {
    // A removal or download names the computer it is for, as the page does; here, the suite's stand-in computer.
    const CONFIRMED = ['/models/delete', '/models/pull'];
    let standIn = null;
    const post = async (path, body) => {
        if (!CONFIRMED.includes(path)) return client.post(`/api/v1${path}`, body);
        standIn = standIn || String((await Device.findOne({ kind: 'local', service: 'ai-base' }))._id);
        return client.post(`/api/v1${path}`, body, { headers: { 'X-Mollama-Device': standIn } });
    };
    const get = (path) => client.get(`/api/v1${path}`);
    const signOut = () => {
        client.clearCookies();
        client.authenticatedAs = null;
    };

    const BIG_DEVICE = { memoryMb: 262144, gpuMemoryMb: 98304, gpuName: 'Test card' };
    const setHardware = async (overrides) => {
        await testStartup.loginAsUser('admin');
        const { data } = await get('/devices');
        await client.put(`/api/v1/devices/${data.devices[0].id}`, { overrides });
    };

    beforeAll(async () => {
        resetState();
        setOllamaClientFactory(fakeOllama);
        await setHardware(BIG_DEVICE);
    });

    afterAll(async () => {
        state.hold = null;
        state.stall = false;
        state.silent = false;
        await downloads.idle();
        downloads.setDiskProbe(null);
        await setHardware({ memoryMb: null, gpuMemoryMb: null, gpuName: '' });
    });

    beforeEach(async () => {
        state.hold = null;
        state.stall = false;
        state.silent = false;
        await downloads.idle();
        resetState();
        Object.assign(downloads, { stallWarnMs: 20000, stallFailMs: 180000, retryMs: 5000, saveWaitMs: 3000 });
        downloads.setDiskProbe(async () => ({ diskFreeMb: 500000, diskTotalMb: 1000000 }));
        await Download.deleteMany({});
        await PersonalModel.deleteMany({});
    });

    describe('GET /models', () => {
        test('refuses a visitor who is not signed in', async () => {
            signOut();
            expect((await get('/models')).status).toBe(401);
        });

        test('lists installed models with plain details', async () => {
            await testStartup.loginAsUser('user');
            const response = await get('/models');

            expect(response.status).toBe(200);
            expect(response.data.ollamaAvailable).toBe(true);
            expect(response.data.ollamaVersion).toBe('9.9.9-test');
            expect(response.data.permissions.manage).toBe(false);
            expect(response.data.models).toHaveLength(2);

            const known = response.data.models.find((model) => model.name === 'qwen2.5-coder:7b');
            expect(known).toMatchObject({
                displayName: 'Qwen 2.5 Coder 7B',
                family: 'testfam',
                parameterSize: '7.6B',
                quantization: 'Q4_K_M',
                contextLength: 32768,
                personal: false,
                usedBy: []
            });
            expect(known.capabilities).toContain('tools');
            expect(known.sizeBytes).toBe(4700 * MB);

            const unknown = response.data.models.find((model) => model.name === 'custom-thing:latest');
            expect(unknown.displayName).toBe('Custom Thing');
            expect(response.data.disk).toEqual(expect.objectContaining({ usedByModelsMb: 4750 }));
        });

        test('answers with an empty list when Ollama is not running', async () => {
            state.up = false;
            await testStartup.loginAsUser('user');
            const response = await get('/models');
            expect(response.status).toBe(200);
            expect(response.data).toMatchObject({ ollamaAvailable: false, models: [] });
        });
    });

    describe('GET /models/running', () => {
        test('reports how much of each loaded model is on the graphics card', async () => {
            state.running = [
                { name: 'qwen2.5-coder:7b', size: 6000 * MB, size_vram: 6000 * MB },
                { name: 'big:30b', size: 20000 * MB, size_vram: 5000 * MB },
                { name: 'cpuonly:1b', size: 1000 * MB, size_vram: 0 }
            ];
            await testStartup.loginAsUser('user');
            const response = await get('/models/running');

            expect(response.status).toBe(200);
            expect(response.data.models.map((model) => [model.gpuPercent, model.healthy])).toEqual([
                [100, true], [25, false], [0, false]
            ]);
        });

        test('explains plainly when Ollama is not running', async () => {
            state.up = false;
            await testStartup.loginAsUser('user');
            const response = await get('/models/running');
            expect(response.status).toBe(503);
            expect(response.data.code).toBe('OLLAMA_DOWN');
        });
    });

    describe('POST /models/show', () => {
        test('returns the definition of an installed model', async () => {
            await testStartup.loginAsUser('user');
            const response = await post('/models/show', { name: 'qwen2.5-coder:7b' });
            expect(response.status).toBe(200);
            expect(response.data.model).toMatchObject({ definition: 'FROM qwen2.5-coder:7b', contextLength: 32768 });
        });

        test('answers 404 in plain words for a model that is not installed', async () => {
            await testStartup.loginAsUser('user');
            const response = await post('/models/show', { name: 'nope:1b' });
            expect(response.status).toBe(404);
            expect(response.data).toMatchObject({ code: 'MODEL_MISSING' });
        });

        test('rejects a malformed name', async () => {
            await testStartup.loginAsUser('user');
            expect((await post('/models/show', { name: 'bad name!' })).status).toBe(400);
            expect((await post('/models/show', {})).status).toBe(400);
        });
    });

    describe('Changing the device needs manage rights', () => {
        test.each([
            ['/models/delete', { name: 'qwen2.5-coder:7b' }],
            ['/models/unload', { name: 'qwen2.5-coder:7b' }],
            ['/models/pull', { name: 'llama3.2:3b' }],
            ['/models/create', { name: 'mine', displayName: 'Mine', from: 'qwen2.5-coder:7b' }],
            ['/models/downloads/cancel', { id: '64b7f0c2a1b2c3d4e5f60718', action: 'cancel' }]
        ])('a regular user is refused on %s', async (path, body) => {
            await testStartup.loginAsUser('user');
            expect((await post(path, body)).status).toBe(403);
            expect(state.models).toHaveLength(2);
        });

        test.each(['creator', 'superCreator'])('a %s is refused too', async (role) => {
            await testStartup.loginAsUser(role);
            expect((await post('/models/delete', { name: 'qwen2.5-coder:7b' })).status).toBe(403);
        });

        test('a visitor who is not signed in is refused', async () => {
            signOut();
            expect((await post('/models/delete', { name: 'qwen2.5-coder:7b' })).status).toBe(401);
        });
    });

    describe('POST /models/delete and /models/unload', () => {
        test('an admin can delete a model', async () => {
            await testStartup.loginAsUser('admin');
            const response = await post('/models/delete', { name: 'custom-thing:latest' });
            expect(response.status).toBe(200);
            expect(state.models.map((model) => model.name)).toEqual(['qwen2.5-coder:7b']);
        });

        test('a removal or download that names no computer of the person\'s is refused, and nothing is removed', async () => {
            await testStartup.loginAsUser('admin');
            const before = state.models.map((model) => model.name);
            const unnamed = { validateStatus: () => true };
            const elsewhere = { headers: { 'X-Mollama-Device': '64b7f0c2a1b2c3d4e5f60718' }, validateStatus: () => true };
            for (const [path, body] of [['/models/delete', { name: before[0] }], ['/models/pull', { name: 'llama3.2:3b' }]]) {
                for (const config of [unnamed, elsewhere]) {
                    const response = await client.post(`/api/v1${path}`, body, config);
                    expect(response.status).toBe(400);
                    expect(response.data).toMatchObject({ code: 'DEVICE_NOT_NAMED', message: 'Choose the computer first. Nothing was removed or downloaded.' });
                }
            }
            expect(state.models.map((model) => model.name)).toEqual(before);
            expect((await get('/models/downloads')).data.downloads.some((job) => job.model === 'llama3.2:3b' && job.status !== 'cancelled')).toBe(false);
        });

        test('deleting a model that is not there answers 404', async () => {
            await testStartup.loginAsUser('admin');
            const response = await post('/models/delete', { name: 'ghost:1b' });
            expect(response.status).toBe(404);
            expect(response.data.code).toBe('MODEL_MISSING');
        });

        test('an owner can unload a model from memory', async () => {
            await testStartup.loginAsUser('owner');
            const response = await post('/models/unload', { name: 'qwen2.5-coder:7b' });
            expect(response.status).toBe(200);
            expect(state.unloaded).toEqual([{ model: 'qwen2.5-coder:7b', keep_alive: 0 }]);
        });
    });

    describe('POST /models/create', () => {
        const careful = {
            name: 'careful-reviewer',
            displayName: 'Careful reviewer',
            from: 'qwen2.5-coder:7b',
            system: 'Check the work for mistakes.',
            parameters: { temperature: 0.2 }
        };

        test('an admin creates a personal model that shows in the library', async () => {
            await testStartup.loginAsUser('admin');
            const response = await post('/models/create', careful);

            expect(response.status).toBe(201);
            expect(state.created[0]).toMatchObject({
                model: 'careful-reviewer', from: 'qwen2.5-coder:7b', system: 'Check the work for mistakes.',
                parameters: { temperature: 0.2 }, stream: false
            });

            const stored = await PersonalModel.findOne({ name: 'careful-reviewer' });
            expect(stored.service).toBe('ai-base');

            const list = await get('/models');
            const mine = list.data.models.find((model) => model.name === 'careful-reviewer:latest');
            expect(mine).toMatchObject({ personal: true, displayName: 'Careful reviewer', basedOn: 'qwen2.5-coder:7b' });
            const base = list.data.models.find((model) => model.name === 'qwen2.5-coder:7b');
            expect(base.usedBy).toEqual(['Careful reviewer']);
        });

        test('a personal model shows its instructions and can be edited', async () => {
            await testStartup.loginAsUser('admin');
            await post('/models/create', careful);
            const before = (await get('/models')).data.models.find((model) => model.name === 'careful-reviewer:latest');
            expect(before).toMatchObject({ system: 'Check the work for mistakes.', parameters: { temperature: 0.2 } });
            expect((await get('/models')).data.models.find((model) => model.name === 'qwen2.5-coder:7b')).toMatchObject({ system: null, parameters: null });

            const response = await post('/models/update', {
                name: 'careful-reviewer:latest', displayName: 'Very careful reviewer', system: 'Check twice.', parameters: { temperature: 0.7, num_ctx: 4096 }
            });
            expect(response.status).toBe(200);
            expect(state.created[1]).toMatchObject({
                model: 'careful-reviewer', from: 'qwen2.5-coder:7b', system: 'Check twice.', parameters: { temperature: 0.7, num_ctx: 4096 }, stream: false
            });
            const after = (await get('/models')).data.models.find((model) => model.name === 'careful-reviewer:latest');
            expect(after).toMatchObject({ displayName: 'Very careful reviewer', basedOn: 'qwen2.5-coder:7b', system: 'Check twice.', parameters: { temperature: 0.7, num_ctx: 4096 } });

            expect((await post('/models/update', { name: 'qwen2.5-coder:7b', system: 'x' })).status).toBe(404);
            expect((await post('/models/update', { name: 'careful-reviewer', from: 'missing:7b' })).status).toBe(404);
            expect((await post('/models/update', { name: 'careful-reviewer', from: 'careful-reviewer' })).status).toBe(404);
            expect((await post('/models/update', { name: 'careful-reviewer' })).status).toBe(400);
            expect(state.created).toHaveLength(2);

            await testStartup.loginAsUser('user');
            expect((await post('/models/update', { name: 'careful-reviewer', system: 'x' })).status).toBe(403);
        });

        test('refuses a name that is already taken', async () => {
            await testStartup.loginAsUser('admin');
            await post('/models/create', careful);
            const again = await post('/models/create', careful);
            expect(again.status).toBe(409);
        });

        test('refuses a base model that is not installed', async () => {
            await testStartup.loginAsUser('admin');
            const response = await post('/models/create', { ...careful, from: 'missing:7b' });
            expect(response.status).toBe(404);
            expect(response.data.code).toBe('MODEL_MISSING');
            expect(state.created).toHaveLength(0);
        });

        test('deleting a personal model removes its record', async () => {
            await testStartup.loginAsUser('admin');
            await post('/models/create', careful);
            await post('/models/delete', { name: 'careful-reviewer:latest' });
            expect(await PersonalModel.countDocuments({})).toBe(0);
        });

        test('rejects an invalid request', async () => {
            await testStartup.loginAsUser('admin');
            expect((await post('/models/create', { ...careful, name: 'Has Spaces' })).status).toBe(400);
            expect((await post('/models/create', { ...careful, system: 'x'.repeat(20001) })).status).toBe(400);
        });
    });

    describe('Catalogue', () => {
        const everything = async (query = '') => {
            const first = await get(`/catalogue${query ? `?${query}` : ''}`);
            const second = await get(`/catalogue?${query ? `${query}&` : ''}page=2`);
            return { first, second, models: [...first.data.models, ...second.data.models] };
        };

        test('is public and lists the models on ollama.com, a page at a time', async () => {
            signOut();
            const { first, second, models } = await everything();
            expect(first.status).toBe(200);
            expect(first.data).toMatchObject({ source: 'ollama.com', page: 1, more: false, query: '', total: catalogue.length + 1, library: libraryNames().length + 1 });
            expect(second.data).toMatchObject({ page: 2, more: false, models: [] });
            expect(first.data.models.map((model) => model.tag).sort()).toEqual([...catalogue.map((model) => model.tag), 'kimi-k3'].sort());
            expect(first.data.models[first.data.models.length - 1]).toMatchObject({ tag: 'kimi-k3', name: 'Kimi K3', cloudOnly: true, sizeMb: 0 });
            expect((await get('/catalogue?all=true')).data).toMatchObject({ more: false, total: catalogue.length + 1 });
            expect(library.marked).toContain('/search?page=2');
            expect(library.asked).toContain('/search');
            expect(models[0].fit).toBeNull();
            const gemma = models.find((model) => model.tag === 'gemma3:12b');
            expect(gemma).toMatchObject({ name: 'Gemma 3 12B', parameters: 12, sizeEstimated: false, sizeMb: 8100, capabilities: ['vision'], pulls: 1234567, updated: 'October 1, 2026' });
            expect(models.find((model) => model.tag === 'qwen2.5-coder:7b').goodFor).toContain('code');
            expect(models.find((model) => model.tag === 'qwen3:30b').moe).toBe(true);
        });

        test('searches the whole library by name', async () => {
            signOut();
            const found = await get('/catalogue?q=gemma&memoryMb=32768&gpuMemoryMb=8192');
            expect(found.data.query).toBe('gemma');
            expect(found.data.models.map((model) => model.tag).sort()).toEqual(['gemma3:12b', 'gemma3:27b', 'gemma3:4b']);
            expect(found.data.models.every((model) => model.fit.verdict)).toBe(true);
            expect(found.data).toMatchObject({ total: 3, fitting: 3, library: libraryNames().length + 1 });
            const kimi = (await get('/catalogue?q=kimi&memoryMb=32768&gpuMemoryMb=8192')).data;
            expect(kimi.models).toHaveLength(1);
            expect(kimi.models[0]).toMatchObject({ cloudOnly: true, pick: null, fit: { verdict: 'cloud', fits: false, label: 'Cloud only' } });
            expect(kimi.fitting).toBe(0);
            expect((await get('/catalogue?q=coder%20qwen3')).data.models.map((model) => model.tag)).toEqual(['qwen3-coder:30b']);
            expect((await get('/catalogue?q=nothing-like-this')).data.models).toEqual([]);
            // A model too large for the computer described says how many like it would hold it, pooled.
            const tiny = (await get('/catalogue?q=gemma&memoryMb=8192&gpuMemoryMb=0')).data.models;
            expect(tiny.find((model) => model.tag === 'gemma3:12b')).toMatchObject({ fit: { fits: false }, pool: { copies: 3 } });
            expect(tiny.find((model) => model.tag === 'gemma3:4b')).toMatchObject({ fit: { fits: false }, pool: { copies: 2 } });
            expect((await get('/catalogue?page=0')).status).toBe(400);
            expect((await get('/catalogue?size=10')).status).toBe(400);
            const small = await get('/catalogue?size=12');
            expect(small.status).toBe(200);
            expect(small.data.size).toBe(12);
            expect(small.data.models.filter((model) => !model.pick).length).toBeLessThanOrEqual(12);
            expect(small.data.models.filter((model) => model.pick).length).toBeLessThanOrEqual(4);
            expect(small.data.paged).toBe(small.data.total - small.data.models.filter((model) => model.pick).length);
            expect((await get('/catalogue')).data.size).toBe(48);
        });

        test('a search forgives spacing and spelling, reads a size, and puts the closest name first', async () => {
            signOut();
            const tags = async (query) => (await get(`/catalogue?${query}`)).data.models.map((model) => model.tag);
            // The name asked for comes before a longer name that starts the same way, and 30b keeps to that size.
            expect(await tags('q=qwen3%2030b')).toEqual(['qwen3:30b', 'qwen3-coder:30b']);
            expect(await tags('q=qwen3:30b')).toEqual(['qwen3:30b', 'qwen3-coder:30b']);
            // Spaces, dots and hyphens in a name do not have to be typed as the library writes them.
            expect((await tags('q=deep%20seek')).sort()).toEqual(['deepseek-r1:14b', 'deepseek-r1:8b']);
            expect(await tags('q=llama%203.2')).toEqual(['llama3.2:3b']);
            expect((await tags('q=qwen%202.5%20coder')).sort()).toEqual(['qwen2.5-coder:32b', 'qwen2.5-coder:7b']);
            // An ability can be searched for by its name.
            expect((await tags('q=vision')).sort()).toEqual(['gemma3:12b', 'gemma3:27b', 'gemma3:4b']);
            // A slip of a letter still finds the model, and the answer says the match is not exact.
            const slip = (await get('/catalogue?q=gemna')).data;
            expect(slip.near).toBe(true);
            expect(slip.models.map((model) => model.tag).sort()).toEqual(['gemma3:12b', 'gemma3:27b', 'gemma3:4b']);
            expect((await get('/catalogue?q=gemma')).data.near).toBe(false);
            expect((await get('/catalogue?q=zzzzzz')).data).toMatchObject({ near: false, models: [], total: 0 });
        });

        test('the list can be narrowed by what a model is for, what it can do and whether it fits, across every page', async () => {
            signOut();
            const ask = async (query) => (await get(`/catalogue?${query}`)).data;
            const code = await ask('purpose=code&size=4');
            expect(code.total).toBeGreaterThan(0);
            expect(code.total).toBeLessThan(catalogue.length);
            expect(code.models.every((model) => model.goodFor.includes('code'))).toBe(true);
            const seeing = await ask('can=vision');
            expect(seeing.models.map((model) => model.tag).sort()).toEqual(['gemma3:12b', 'gemma3:27b', 'gemma3:4b']);
            expect((await ask('can=tools,thinking')).models.every((model) => model.capabilities.includes('tools') && model.capabilities.includes('thinking'))).toBe(true);
            expect((await ask('can=vision&q=27b')).models.map((model) => model.tag)).toEqual(['gemma3:27b']);
            const small = await ask('fits=true&memoryMb=8192&gpuMemoryMb=4096');
            const whole = await ask('memoryMb=8192&gpuMemoryMb=4096');
            expect(small.total).toBe(whole.fitting);
            expect(small.total).toBeLessThan(whole.total);
            expect(small.models.every((model) => model.fit.fits)).toBe(true);
            // The count is of the whole narrowed list, not of the page in hand.
            const paged = await ask('purpose=chat&size=4');
            expect(paged.models.filter((model) => !model.pick).length).toBeLessThanOrEqual(4);
            expect(paged.paged).toBeGreaterThan(4);
            // Ranges: the download's size, the memory needed to run, and the size in billions of parameters.
            const mid = await ask('minSizeMb=4000&maxSizeMb=10000');
            expect(mid.total).toBeGreaterThan(0);
            expect(mid.models.every((model) => model.sizeMb >= 4000 && model.sizeMb <= 10000)).toBe(true);
            expect(mid.models.some((model) => model.cloudOnly)).toBe(false);
            const big = await ask('minParams=30');
            expect(big.models.map((model) => model.tag).sort()).toEqual(['llama3.3:70b', 'qwen2.5-coder:32b', 'qwen3-coder:30b', 'qwen3:30b']);
            expect((await ask('maxParams=4')).models.every((model) => model.parameters <= 4)).toBe(true);
            const light = await ask('maxMemoryMb=6000&memoryMb=32768&gpuMemoryMb=8192');
            expect(light.total).toBeGreaterThan(0);
            expect(light.models.every((model) => model.fit.memoryNeededMb <= 6000)).toBe(true);
            expect((await ask('maxMemoryMb=6000')).total).toBe(light.total);
            expect((await ask('minParams=7&maxParams=9&can=tools')).models.every((model) => model.parameters >= 7 && model.parameters <= 9 && model.capabilities.includes('tools'))).toBe(true);
            expect((await get('/catalogue?minParams=big')).status).toBe(400);
            expect((await get('/catalogue?can=flying')).status).toBe(400);
            expect((await get('/catalogue?purpose=cooking')).status).toBe(400);
        });

        test('says plainly when ollama.com cannot be reached or its page cannot be read', async () => {
            signOut();
            setLibraryFetch(fakeLibrary);
            library.down = true;
            try {
                const response = await get('/catalogue');
                expect(response.status).toBe(502);
                expect(response.data).toMatchObject({ code: 'LIBRARY_UNREACHABLE' });
                expect(response.data.message).toMatch(/ollama\.com/);
                library.down = false;
                library.empty = true;
                expect((await get('/catalogue')).data).toMatchObject({ code: 'LIBRARY_UNREADABLE' });
            } finally {
                library.down = false;
                library.empty = false;
                setLibraryFetch(fakeLibrary);
            }
            expect((await get('/catalogue')).status).toBe(200);
        });

        test('reads sizes, abilities and counts from the library pages', () => {
            expect(parseParameters('12b')).toBe(12);
            expect(parseParameters('270m')).toBe(0.27);
            expect(parseParameters('e4b')).toBe(4);
            expect(parseParameters('8x7b')).toBe(56);
            expect(parseParameters('29.2M')).toBeNull();
            expect(parseParameters('latest')).toBeNull();
            expect(['gemma3:12b', 'qwen2.5-coder:7b', 'deepseek-r1:14b', 'gpt-oss:20b', 'phi4-mini:3.8b', 'mixtral:8x7b', 'glm-5.3:latest', 'someone/unlisted:q4'].map(friendlyName))
                .toEqual(['Gemma 3 12B', 'Qwen 2.5 Coder 7B', 'Deepseek R1 14B', 'GPT OSS 20B', 'Phi 4 Mini 3.8B', 'Mixtral 8x7B', 'GLM 5.3', 'someone/unlisted:q4']);
            const [model, other] = parseLibrary('<a href="/library/duck" class="x"><h2><span>duck</span></h2><span>tools</span><span>1b</span><span>7b</span><p>Quacks &amp; codes.</p><span title="2,500 downloads"><span>2.5K</span></span></a><a href="/library/duck:7b">tag</a><a href="/library/goose"><p>Honks.</p><span>cloud</span></a>');
            expect(model).toEqual({ name: 'duck', description: 'Quacks & codes.', capabilities: ['tools'], sizes: ['1b', '7b'], pulls: 2500, updated: null });
            expect(other).toMatchObject({ name: 'goose', capabilities: ['cloud'], sizes: [] });
            expect(parseLibrary('<html>nothing</html>')).toEqual([]);
            expect([...parseLibrarySizes('<a href="/library/duck:7b"><span>duck:7b</span> abc • 4.4GB • 8K</a><a href="/library/duck:1b">x • 815MB •</a>')]).toEqual([['7b', 4506], ['1b', 815]]);
        });

        test('gives verdicts for the specs a visitor enters', async () => {
            signOut();
            const { first: response, models } = await everything('memoryMb=32768&gpuMemoryMb=8192');
            expect(response.status).toBe(200);
            const verdict = (tag) => models.find((model) => model.tag === tag).fit.verdict;
            expect(verdict('llama3.1:8b')).toBe('gpu');
            expect(verdict('qwen3-coder:30b')).toBe('mixed');
            expect(verdict('llama3.3:70b')).toBe('too_large');
            expect(response.data.models.slice(0, 3).map((model) => model.pick)).toEqual(['fast', 'balanced', 'best']);
            expect(response.data.reserved).toEqual({ gpuMemoryMb: 1536, memoryMb: 4096 });
            const notes = (await get('/catalogue?memoryMb=32768&gpuMemoryMb=8192&page=2')).data.notes.join(' ');
            expect(notes).toMatch(/mixture-of-experts/);
            expect(response.data.notes.join(' ')).not.toMatch(/two 7 to 8B/);
        });

        test('explains what the specs mean: two models at once, no graphics card, nothing fits', async () => {
            signOut();
            const notes = async (query) => (await get(`/catalogue?${query}`)).data.notes.join(' ');
            expect(await notes('memoryMb=65536&gpuMemoryMb=24576')).toMatch(/two 7 to 8B models at once/);
            const noCard = await get('/catalogue?memoryMb=16384&gpuMemoryMb=0');
            expect(noCard.data.notes.join(' ')).toMatch(/No graphics card/);
            expect(noCard.data.models.filter((model) => model.fit.fits).every((model) => model.fit.verdict === 'cpu')).toBe(true);
            const small = await get('/catalogue?memoryMb=8192&gpuMemoryMb=4096');
            expect(small.data.models.some((model) => model.pick)).toBe(true);
            expect(await notes('memoryMb=1024&gpuMemoryMb=0')).toMatch(/None of the listed models fits/);
            expect((await get('/catalogue')).data.notes).toEqual([]);
        });

        test('gives the home page a sample: models that run fully, some that need system memory, and a few too large', async () => {
            signOut();
            const response = await get('/catalogue?memoryMb=32768&gpuMemoryMb=8192&sample=true');
            expect(response.status).toBe(200);
            const verdicts = response.data.models.map((model) => model.fit.verdict);
            const count = (verdict) => verdicts.filter((found) => found === verdict).length;
            expect(count('gpu')).toBeGreaterThan(0);
            expect(count('gpu')).toBeLessThanOrEqual(6);
            expect(count('mixed')).toBeGreaterThan(0);
            expect(count('mixed')).toBeLessThanOrEqual(3);
            expect(count('too_large')).toBeGreaterThan(0);
            expect(count('too_large')).toBeLessThanOrEqual(3);
            expect(new Set(response.data.models.map((model) => model.tag)).size).toBe(response.data.models.length);
            expect(response.data.models.some((model) => model.cloudOnly)).toBe(false);
            expect(response.data).toMatchObject({ more: false, total: catalogue.length + 1 });
            expect(response.data.fitting).toBeGreaterThan(count('gpu') + count('mixed') - 1);
            expect((await get('/catalogue?sample=true')).data.models.length).toBe(catalogue.length + 1);
        });

        test('a chip whose graphics share the system memory does not have that memory counted twice', async () => {
            const model = { sizeMb: 17000, parameters: 27 };
            const separate = { memoryMb: 24576, gpuMemoryMb: 16384 };
            expect(fitModel(model, separate).verdict).toBe('mixed');
            expect(fitModel(model, { ...separate, gpuShared: true }).verdict).toBe('too_large');
            expect(fitModel({ sizeMb: 8100, parameters: 12 }, { ...separate, gpuShared: true }).verdict).toBe('gpu');

            signOut();
            const apart = (await get('/catalogue?memoryMb=24576&gpuMemoryMb=16384&all=true')).data;
            const shared = (await get('/catalogue?memoryMb=24576&gpuMemoryMb=16384&shared=true&all=true')).data;
            expect(shared.hardware.gpuShared).toBe(true);
            expect(shared.fitting).toBeLessThan(apart.fitting);
            expect(shared.models.find((entry) => entry.tag === 'gemma3:27b').fit.verdict).toBe('too_large');
            expect(apart.models.find((entry) => entry.tag === 'gemma3:27b').fit.verdict).toBe('mixed');
        });

        test('rejects nonsense specs', async () => {
            signOut();
            expect((await get('/catalogue?memoryMb=-5')).status).toBe(400);
            expect((await get('/catalogue?memoryMb=abc')).status).toBe(400);
            expect((await get('/catalogue?somethingElse=1')).status).toBe(400);
        });

        test('the device catalogue needs sign-in and agrees with the public verdicts', async () => {
            signOut();
            const devicesAnon = await get('/devices/64b7f0c2a1b2c3d4e5f60718/catalogue');
            expect(devicesAnon.status).toBe(401);

            await testStartup.loginAsUser('admin');
            const { data: deviceList } = await get('/devices');
            const device = deviceList.devices[0];
            await client.put(`/api/v1/devices/${device.id}`, { overrides: { memoryMb: 32768, gpuMemoryMb: 8192, gpuName: 'Test' } });

            const mine = await get(`/devices/${device.id}/catalogue`);
            expect(mine.status).toBe(200);
            expect(mine.data.permissions.manage).toBe(true);
            expect(mine.data.models.find((model) => model.tag === 'qwen2.5-coder:7b').installed).toBe(true);
            expect(mine.data.models.find((model) => model.tag === 'llama3.2:3b').installed).toBe(false);
            // A computer's list holds only what can be downloaded onto it: models that run only online are left out.
            expect(mine.data.models.some((model) => model.cloudOnly)).toBe(false);
            expect((await get(`/devices/${device.id}/catalogue?q=kimi`)).data.models).toEqual([]);

            signOut();
            const visitor = await get('/catalogue?memoryMb=32768&gpuMemoryMb=8192');
            const verdicts = (data) => data.models.filter((model) => !model.cloudOnly).map((model) => [model.tag, model.fit.verdict]).sort();
            expect(verdicts(mine.data)).toEqual(verdicts(visitor.data));

            // The list for a computer is only the list: the recommended models are asked for on their own, and no
            // search or filter changes them.
            expect(mine.data.models.every((model) => model.pick === null && !model.pickLabel)).toBe(true);
            expect(mine.data.paged).toBe(mine.data.total);
            const picks = visitor.data.models.filter((model) => model.pick).map((model) => [model.tag, model.pick]);
            expect(picks.length).toBeGreaterThanOrEqual(3);
            expect((await get(`/devices/${device.id}/recommended`)).status).toBe(401);
            await testStartup.loginAsUser('admin');
            const recommended = await get(`/devices/${device.id}/recommended`);
            expect(recommended.data.models.map((model) => [model.tag, model.pick])).toEqual(picks);
            expect(recommended.data.models.every((model) => model.pickLabel && typeof model.installed === 'boolean' && typeof model.fitsDisk === 'boolean' && model.fit.place)).toBe(true);
            const narrowed = await get(`/devices/${device.id}/catalogue?q=gemma&size=4`);
            expect(narrowed.data.models.length).toBeLessThanOrEqual(4);
            expect(narrowed.data.models.every((model) => model.tag.includes('gemma'))).toBe(true);
            expect((await get('/devices/64b7f0c2a1b2c3d4e5f60718/recommended')).status).toBe(404);

            await setHardware(BIG_DEVICE);
        });

        test('marks models that will not fit on the disk', async () => {
            downloads.setDiskProbe(async () => ({ diskFreeMb: 500000, diskTotalMb: 1000000 }));
            await testStartup.loginAsUser('user');
            const { data: deviceList } = await get('/devices');
            const response = await get(`/devices/${deviceList.devices[0].id}/catalogue`);
            expect(response.data.models.every((model) => typeof model.fitsDisk === 'boolean')).toBe(true);
        });
    });

    describe('Downloads', () => {
        const finished = async (id, status = 'completed') => {
            for (let attempt = 0; attempt < 200; attempt++) {
                const job = (await get('/models/downloads')).data.downloads.find((download) => download.id === id);
                if (job?.status === status) return job;
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
            throw new Error(`download ${id} never became ${status}`);
        };

        const halfway = async (id) => {
            for (let attempt = 0; attempt < 200; attempt++) {
                const job = (await get('/models/downloads')).data.downloads.find((download) => download.id === id);
                if (job?.status === 'downloading' && job.percent >= 50) return job;
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
            throw new Error(`download ${id} never reached halfway`);
        };

        test('a finished download and a finished reply are announced over the notification socket', async () => {
            await testStartup.loginAsUser('admin');
            const token = (await client.get('/api/v1/auth/ws-token')).data.token;
            const messages = [];
            const ws = new WebSocket(`ws://localhost:${testStartup.port}/notifications?token=${encodeURIComponent(token)}`);
            ws.addEventListener('message', (event) => messages.push(JSON.parse(event.data)));
            await new Promise((resolve, reject) => {
                ws.addEventListener('open', resolve);
                ws.addEventListener('error', () => reject(new Error('socket error')));
            });
            const seen = async (type) => {
                for (let attempt = 0; attempt < 200; attempt++) {
                    const found = messages.find((message) => message.type === type);
                    if (found) return found;
                    await new Promise((resolve) => setTimeout(resolve, 25));
                }
                throw new Error(`no ${type}; saw ${messages.map((message) => message.type).join(', ')}`);
            };

            const job = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await seen('activity:changed');
            const finished = await seen('download:finished');
            expect(finished.data).toMatchObject({ level: 'success', message: 'llama3.2:3b has finished downloading.', model: 'llama3.2:3b', id: job.id });
            expect(messages.filter((message) => message.type === 'download:finished')).toHaveLength(1);

            const bad = (await post('/models/pull', { name: 'nosuch-model:9b' })).data.download;
            const failed = await seen('download:failed');
            expect(failed.data).toMatchObject({ level: 'error', id: bad.id });
            expect(failed.data.message).toMatch(/nosuch-model:9b could not be downloaded/);

            const chat = (await post('/chats', { model: 'qwen2.5-coder:7b' })).data.chat;
            const answer = await client.post(`/api/v1/chats/${chat.id}/messages`, { content: 'hello there' });
            expect(answer.status).toBe(200);
            const ready = await seen('reply:finished');
            expect(ready.data).toMatchObject({ level: 'info', chatId: chat.id, path: `/chat/${chat.id}` });
            expect(ready.data.message).toContain('hello there');

            // A reply that fails is told the same way, so it is seen from any page.
            state.chatErrors = ['something broke in the model'];
            await client.post(`/api/v1/chats/${chat.id}/messages`, { content: 'and again' });
            state.chatErrors = [];
            const broken = await seen('reply:failed');
            expect(broken.data).toMatchObject({ level: 'error', title: 'Reply failed', chatId: chat.id, path: `/chat/${chat.id}` });
            expect(broken.data.message).toMatch(/^The reply in ".*" stopped\. \S/);
            expect(broken.data.code).toBeTruthy();

            // An Arena master's finished reply opens its project on the Arena page.
            const master = (await post('/chats', { model: 'qwen2.5-coder:7b', skillsOnly: true })).data.chat;
            const plan = (await post('/arena/projects', { name: 'Shop', master: { chatId: master.id, model: 'qwen2.5-coder:7b' } })).data.project;
            messages.length = 0;
            await client.post(`/api/v1/chats/${master.id}/messages`, { content: 'plan a shop' });
            expect((await seen('reply:finished')).data.path).toBe(`/arena?project=${plan.id}`);
            ws.close();
        });

        test('an admin starts a download that finishes in the background', async () => {
            await testStartup.loginAsUser('admin');
            const response = await post('/models/pull', { name: 'llama3.2:3b' });

            expect(response.status).toBe(202);
            expect(response.data.download).toMatchObject({ model: 'llama3.2:3b' });
            expect(['queued', 'downloading']).toContain(response.data.download.status);

            const job = await finished(response.data.download.id);
            expect(job).toMatchObject({ percent: 100, completedBytes: 10 * MB, totalBytes: 10 * MB, error: null });
            expect(state.models.some((model) => model.name === 'llama3.2:3b')).toBe(true);

            const stored = await Download.findById(job.id);
            expect(stored.service).toBe('ai-base');
            expect(stored.finishedAt).toBeInstanceOf(Date);
        });

        test('refuses a download that will not fit, before it starts', async () => {
            downloads.setDiskProbe(async () => ({ diskFreeMb: 1500, diskTotalMb: 100000 }));
            await testStartup.loginAsUser('admin');
            const response = await post('/models/pull', { name: 'llama3.3:70b' });

            expect(response.status).toBe(422);
            expect(response.data).toMatchObject({ code: 'DISK_FULL', neededMb: 43000, freeMb: 1500 });
            expect(response.data.message).toMatch(/42 GB|43 GB/);
            expect(await Download.countDocuments({})).toBe(0);
        });

        test('counts downloads still to come on the same computer before taking another', async () => {
            downloads.setDiskProbe(async () => ({ diskFreeMb: 30000, diskTotalMb: 100000 }));
            await testStartup.loginAsUser('admin');
            // A paused download of 19 GB, a quarter done, still needs about 14 GB of the 30 GB free.
            await Download.create({ model: 'qwen3:30b', device: null, status: 'paused', requestedBy: testStartup.admin.id, totalBytes: 19000 * 1024 * 1024, completedBytes: 4750 * 1024 * 1024 });
            const tooMuch = await post('/models/pull', { name: 'qwen2.5-coder:32b' });
            expect(tooMuch.status).toBe(422);
            expect(tooMuch.data).toMatchObject({ code: 'DISK_FULL', neededMb: 20000, freeMb: 30000 - 14250 });
            const fits = await post('/models/pull', { name: 'phi4:14b' });
            expect(fits.status).toBe(202);
            await downloads.stop(fits.data.download.id, 'cancel');
        });

        test('finds GGUF models on Hugging Face, lists their downloads one per size, and checks one against the disk', async () => {
            const asked = [];
            const repo = 'someone/Tiny-Chat-8B-GGUF';
            const file = (rfilename, mb) => ({ rfilename, size: mb * 1024 * 1024 });
            setTrainFetch(async (address) => {
                asked.push(address);
                const json = (body, status = 200) => ({ ok: status < 400, status, json: async () => body });
                if (address.includes('/api/models?search=')) return json([{ id: repo, downloads: 900, likes: 12, lastModified: '2026-11-01T00:00:00Z' }, { id: 'someone/Locked-GGUF', gated: 'manual' }]);
                if (address.includes(`/api/models/${repo}?blobs=true`)) {
                    return json({ id: repo, gguf: { total: 8030000000 }, cardData: { license: 'apache-2.0' }, siblings: [
                        file('Tiny-Chat-8B-Q8_0.gguf', 8100), file('Tiny-Chat-8B-Q4_K_M.gguf', 4700), file('README.md', 0),
                        file('big/Tiny-Chat-8B-F16-00001-of-00002.gguf', 9000), file('mmproj-Tiny-Chat-F16.gguf', 600)
                    ] });
                }
                return json({ error: 'Repository not found' }, 404);
            });
            try {
                await testStartup.loginAsUser('admin');
                expect((await get('/huggingface?q=ti')).data.models).toEqual([]);
                expect(asked).toEqual([]);
                const found = (await get('/huggingface?q=tiny chat')).data.models;
                expect(found).toEqual([{ repo, downloads: 900, likes: 12, updated: '2026-11-01T00:00:00Z', parameters: 8 }]);
                expect(asked[0]).toBe('https://huggingface.co/api/models?search=tiny%20chat&filter=gguf&sort=downloads&direction=-1&limit=20');

                const device = (await get('/devices')).data.devices[0];
                const files = (await get(`/huggingface/files?repo=${repo}&device=${device.id}`)).data;
                expect(files).toMatchObject({ repo, parameters: 8, licence: 'apache-2.0' });
                expect(files.quants.map((one) => [one.quant, one.sizeMb, one.name])).toEqual([['Q4_K_M', 4700, `hf.co/${repo}:Q4_K_M`], ['Q8_0', 8100, `hf.co/${repo}:Q8_0`]]);
                expect(files.quants[0].fit.verdict).toBeTruthy();
                expect((await get('/huggingface/files?repo=someone/missing')).data.code).toBe('HUB_NOT_FOUND');

                downloads.setDiskProbe(async () => ({ diskFreeMb: 6000, diskTotalMb: 100000 }));
                const tooMuch = await post('/models/pull', { name: `hf.co/${repo}:Q8_0` });
                expect(tooMuch.data).toMatchObject({ code: 'DISK_FULL', neededMb: 8100 });
                const fits = await post('/models/pull', { name: `hf.co/${repo}:Q4_K_M` });
                expect(fits.status).toBe(202);
                await downloads.stop(fits.data.download.id, 'cancel');
            } finally {
                setTrainFetch();
            }
        });

        test('a computer\'s list holds the library\'s models and Hugging Face\'s in one, each model once, with the same fit check', async () => {
            const page = (models, next = null) => ({ ok: true, status: 200, headers: new Headers(next ? { link: `<${next}>; rel="next"` } : {}), json: async () => models });
            const asked = [];
            setTrainFetch(async (address) => {
                asked.push(address);
                if (address.includes('cursor=two')) return page([{ id: 'someone/Late-3B-GGUF', gguf: { total: 3.1e9 }, downloads: 3 }]);
                return page([
                    { id: 'someone/phi-4-GGUF', gguf: { total: 14.7e9 }, downloads: 50 },
                    { id: 'other/Phi-4-GGUF', gguf: { total: 14.7e9 }, downloads: 40 },
                    { id: 'someone/Tiny-Chat-8B-GGUF', gguf: { total: 8.03e9, context_length: 32768 }, downloads: 900, pipeline_tag: 'image-text-to-text' },
                    { id: 'someone/Locked-GGUF', gated: 'manual', gguf: { total: 1e9 } },
                    { id: 'someone/No-Facts-GGUF' }
                ], 'https://huggingface.co/api/models?cursor=two');
            });
            try {
                await testStartup.loginAsUser('admin');
                const device = (await get('/devices')).data.devices[0];
                const list = (await get(`/devices/${device.id}/catalogue?size=48&all=true`)).data;
                // The library's phi4 gains the most downloaded copy from Hugging Face; the second copy is not shown again.
                expect(list.models.find((model) => model.tag === 'phi4:14b')).toMatchObject({ hub: 'someone/phi-4-GGUF' });
                expect(list.models.some((model) => /phi-4/i.test(model.tag))).toBe(false);
                // A model only on Hugging Face is a card of its own, its size estimated from its parameters and fitted the same way.
                expect(list.models.find((model) => model.tag === 'hf.co/someone/Tiny-Chat-8B-GGUF')).toMatchObject({ source: 'huggingface', hub: 'someone/Tiny-Chat-8B-GGUF', name: 'Tiny-Chat-8B', parameters: 8, sizeEstimated: true, capabilities: ['vision'], fit: { verdict: expect.any(String) } });
                expect(list.models.find((model) => model.tag === 'hf.co/someone/Tiny-Chat-8B-GGUF').sizeMb).toBe(Math.round(8.03e9 * 0.6 / (1024 * 1024)));
                expect(list.models.some((model) => /Locked|No-Facts/.test(model.tag))).toBe(false);
                // With nothing searched or chosen, the best fits lead: fully on the graphics card, then the processor alone, then with system memory's help.
                const rank = { gpu: 0, cpu: 1, mixed: 2, too_large: 3 };
                const ranks = list.models.map((model) => rank[model.fit.verdict]);
                expect(ranks).toEqual([...ranks].sort((a, b) => a - b));
                // The list stops at 200 and says whether there is more; the next page of Hugging Face is read only when needed.
                expect(list).toMatchObject({ limit: 200, hubDown: false });
                expect(list.models.some((model) => model.tag === 'hf.co/someone/Late-3B-GGUF')).toBe(true);
                expect(asked[0]).toContain('filter=gguf');
                const searched = (await get(`/devices/${device.id}/catalogue?q=tiny`)).data;
                expect(asked.some((address) => address.includes('search=tiny'))).toBe(true);
                expect(searched.models.some((model) => model.tag === 'hf.co/someone/Tiny-Chat-8B-GGUF')).toBe(true);
            } finally {
                setTrainFetch();
            }
        });

        test('a Hugging Face helper that cannot chat alone is left out, and a parameter count far under the size its name says is taken from the name', () => {
            const entry = (id, total, architecture = 'gemma4') => hubEntry({ id, gguf: { total, architecture } });
            expect(entry('AtomicChat/gemma-4-E4B-it-assistant-GGUF', 77993732, 'gemma4-assistant')).toBeNull();
            expect(entry('magnitudedev/gemma-4-E4B-it-qat-MTP-GGUF', 77993732)).toBeNull();
            expect(entry('meshllm/gemma-4-E4B-it-Q4_K_M-layers', 120600065)).toBeNull();
            expect(entry('cmod/gemma4-e4b-rp-GGUF', 9779200)).toMatchObject({ parameters: 4, sizeMb: Math.round(4e9 * 0.6 / (1024 * 1024)) });
            expect(entry('unsloth/gemma-4-E4B-it-GGUF', 7518069290)).toMatchObject({ parameters: 7.5 });
            expect(entry('HuggingFaceTB/SmolLM2-135M-Instruct-GGUF', 134515008, 'llama')).toMatchObject({ parameters: 0.1 });
        });

        test('stops an unlisted model that turns out to be too large', async () => {
            downloads.setDiskProbe(async () => ({ diskFreeMb: 2, diskTotalMb: 100000 }));
            state.pullSizeMb = 50;
            await testStartup.loginAsUser('admin');
            const response = await post('/models/pull', { name: 'someone/unlisted:q4' });
            const job = await finished(response.data.download.id, 'failed');
            expect(job.error.code).toBe('DISK_FULL');
            expect(state.models.some((model) => model.name === 'someone/unlisted:q4')).toBe(false);
        });

        test('runs one download at a time and queues the next', async () => {
            state.hold = true;
            await testStartup.loginAsUser('admin');
            const first = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await halfway(first.id);
            const second = (await post('/models/pull', { name: 'mistral:7b' })).data.download;

            const during = (await get('/models/downloads')).data.downloads;
            expect(during.find((job) => job.id === first.id)).toMatchObject({ status: 'downloading', percent: 50 });
            expect(during.find((job) => job.id === second.id).status).toBe('queued');

            state.hold = null;
            await finished(first.id);
            await finished(second.id);
            expect(state.models.map((model) => model.name)).toEqual(expect.arrayContaining(['llama3.2:3b', 'mistral:7b']));
        });

        test('asking again for the same model does not start a second download', async () => {
            state.hold = true;
            await testStartup.loginAsUser('admin');
            const first = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            const again = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            expect(again.id).toBe(first.id);
            expect(await Download.countDocuments({})).toBe(1);
            state.hold = null;
            await finished(first.id);
        });

        test('pauses a download and resumes it', async () => {
            state.hold = true;
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await halfway(job.id);

            const paused = await post('/models/downloads/cancel', { id: job.id, action: 'pause' });
            expect(paused.status).toBe(200);
            expect(paused.data.download).toMatchObject({ status: 'paused', percent: 50 });
            expect(state.models.some((model) => model.name === 'llama3.2:3b')).toBe(false);

            state.hold = null;
            const resumed = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            expect(resumed.id).toBe(job.id);
            await finished(job.id);
        });

        test('cancels a download', async () => {
            state.hold = true;
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await halfway(job.id);

            const cancelled = await post('/models/downloads/cancel', { id: job.id, action: 'cancel' });
            expect(cancelled.data.download.status).toBe('cancelled');
            state.hold = null;
            await downloads.idle();
            expect(state.models.some((model) => model.name === 'llama3.2:3b')).toBe(false);
        });

        test('cancels a download that is still waiting in the queue', async () => {
            state.hold = true;
            await testStartup.loginAsUser('admin');
            const first = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await halfway(first.id);
            const second = (await post('/models/pull', { name: 'mistral:7b' })).data.download;

            const cancelled = await post('/models/downloads/cancel', { id: second.id, action: 'cancel' });
            expect(cancelled.data.download.status).toBe('cancelled');
            state.hold = null;
            await finished(first.id);
            await downloads.idle();
            expect(state.models.some((model) => model.name === 'mistral:7b')).toBe(false);
        });

        test('reports an interrupted download in plain words and lets it resume', async () => {
            state.pullFailsMidway = true;
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            const failed = await finished(job.id, 'failed');
            expect(failed.error).toMatchObject({ code: 'DOWNLOAD_INTERRUPTED' });
            expect(failed.error.action).toMatch(/resume/i);

            state.pullFailsMidway = false;
            const retry = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await finished(retry.id);
        });

        test('reports that Ollama is not running', async () => {
            state.up = false;
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            const failed = await finished(job.id, 'failed');
            expect(failed.error.code).toBe('OLLAMA_DOWN');
        });

        test('picks up a download that was interrupted by a restart', async () => {
            await testStartup.loginAsUser('admin');
            const stale = await Download.create({
                model: 'llama3.2:3b', status: 'downloading', completedBytes: 3 * MB, totalBytes: 10 * MB,
                requestedBy: testStartup.admin.id || testStartup.admin._id
            });
            await downloads.recover();
            const job = await finished(stale.id);
            expect(job.percent).toBe(100);
        });

        test('a regular user can watch downloads but not change them', async () => {
            state.hold = true;
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await halfway(job.id);

            await testStartup.loginAsUser('user');
            const list = await get('/models/downloads');
            expect(list.status).toBe(200);
            expect(list.data.permissions.manage).toBe(false);
            expect(list.data.downloads[0].id).toBe(job.id);
            expect((await post('/models/downloads/cancel', { id: job.id, action: 'cancel' })).status).toBe(403);

            state.hold = null;
            await testStartup.loginAsUser('admin');
            await finished(job.id);
        });

        test('rejects a malformed cancel request and an unknown download', async () => {
            await testStartup.loginAsUser('admin');
            expect((await post('/models/downloads/cancel', { id: 'nope', action: 'cancel' })).status).toBe(400);
            expect((await post('/models/downloads/cancel', { id: '64b7f0c2a1b2c3d4e5f60718', action: 'explode' })).status).toBe(400);
            expect((await post('/models/downloads/cancel', { id: '64b7f0c2a1b2c3d4e5f60718', action: 'cancel' })).status).toBe(404);
        });

        const until = async (id, check, what) => {
            for (let attempt = 0; attempt < 200; attempt++) {
                const job = (await get('/models/downloads')).data.downloads.find((download) => download.id === id);
                if (job && check(job)) return job;
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
            throw new Error(`download ${id} never ${what}`);
        };

        test('says so when no data is arriving, then carries on when it returns', async () => {
            downloads.stallWarnMs = 100;
            state.stall = true;
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;

            const stalled = await until(job.id, (current) => current.stalled && current.percent >= 50, 'reported a stall');
            expect(stalled).toMatchObject({ status: 'downloading', percent: 50, speedBps: 0, error: null });

            state.stall = false;
            const done = await finished(job.id);
            expect(done.stalled).toBe(false);
        });

        test('a stalled download can still be paused and cancelled', async () => {
            downloads.stallWarnMs = 100;
            state.stall = true;
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await until(job.id, (current) => current.stalled, 'reported a stall');

            const paused = await post('/models/downloads/cancel', { id: job.id, action: 'pause' });
            expect(paused.data.download).toMatchObject({ status: 'paused', stalled: false });

            const cancelled = await post('/models/downloads/cancel', { id: job.id, action: 'cancel' });
            expect(cancelled.data.download.status).toBe('cancelled');
        });

        test('gives up on a download that stays stalled, in plain words, and lets it resume', async () => {
            downloads.stallWarnMs = 100;
            downloads.stallFailMs = 400;
            state.stall = true;
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;

            const failed = await finished(job.id, 'failed');
            expect(failed.error.code).toBe('DOWNLOAD_INTERRUPTED');
            expect(failed.error.action).toMatch(/resume/i);
            expect(failed.stalled).toBe(false);

            state.stall = false;
            const retry = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            expect(retry.id).toBe(job.id);
            expect(retry.error).toBeNull();
            await finished(retry.id);
            expect(await Download.countDocuments({ model: 'llama3.2:3b' })).toBe(1);
        });

        test('gives up when a download never gets going', async () => {
            downloads.stallWarnMs = 100;
            downloads.stallFailMs = 300;
            state.silent = true;
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            const failed = await finished(job.id, 'failed');
            expect(failed.error.code).toBe('DOWNLOAD_INTERRUPTED');
            state.silent = false;
        });

        test('keeps downloading when progress cannot be saved, and saves once it can', async () => {
            const realUpdate = Download.updateOne;
            downloads.retryMs = 50;
            downloads.saveWaitMs = 200;
            state.hold = true;
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await halfway(job.id);

            try {
                Download.updateOne = () => Promise.reject(new Error('database is unreachable'));
                state.hold = null;

                const shown = await finished(job.id);
                expect(shown.percent).toBe(100);
                expect(state.models.some((model) => model.name === 'llama3.2:3b')).toBe(true);
                expect((await Download.findById(job.id)).status).not.toBe('completed');

                const next = (await post('/models/pull', { name: 'mistral:7b' })).data.download;
                await finished(next.id);
            } finally {
                Download.updateOne = realUpdate;
            }

            for (let attempt = 0; attempt < 200; attempt++) {
                if ((await Download.findById(job.id)).status === 'completed') break;
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
            const stored = await Download.findById(job.id);
            expect(stored.status).toBe('completed');
            expect(stored.finishedAt).toBeInstanceOf(Date);
        });

        test('a download whose result could not be saved can still be paused', async () => {
            const realUpdate = Download.updateOne;
            downloads.retryMs = 50;
            downloads.saveWaitMs = 200;
            state.hold = true;
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await halfway(job.id);

            try {
                Download.updateOne = () => Promise.reject(new Error('database is unreachable'));
                const paused = await post('/models/downloads/cancel', { id: job.id, action: 'pause' });
                expect(paused.data.download.status).toBe('paused');
            } finally {
                Download.updateOne = realUpdate;
            }

            state.hold = null;
            const resumed = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            expect(resumed.id).toBe(job.id);
            await finished(job.id);
        });

        test('says plainly when the database cannot be reached', async () => {
            const realCheck = health.databaseReady;
            await testStartup.loginAsUser('admin');
            try {
                health.databaseReady = () => false;
                for (const response of [await get('/models/downloads'), await get('/devices'), await post('/models/pull', { name: 'llama3.2:3b' })]) {
                    expect(response.status).toBe(503);
                    expect(response.data).toMatchObject({ success: false, code: 'DATABASE_DOWN' });
                    expect(response.data.action).toMatch(/internet/i);
                }
            } finally {
                health.databaseReady = realCheck;
            }
            expect((await get('/models/downloads')).status).toBe(200);
        });

        test('refuses a listed model that is too large for the device, before it is queued', async () => {
            await setHardware({ memoryMb: 32768, gpuMemoryMb: 8192, gpuName: 'Test card' });
            const response = await post('/models/pull', { name: 'llama3.3:70b' });
            await setHardware(BIG_DEVICE);

            expect(response.status).toBe(422);
            expect(response.data).toMatchObject({ success: false, code: 'MODEL_TOO_LARGE' });
            expect(response.data.message).toMatch(/8 GB of graphics memory and 32 GB of system memory/);
            expect(response.data.action).toMatch(/smaller/i);
            expect(await Download.countDocuments({})).toBe(0);
        });

        test('still queues a listed model that fits', async () => {
            await setHardware({ memoryMb: 32768, gpuMemoryMb: 8192, gpuName: 'Test card' });
            const response = await post('/models/pull', { name: 'qwen3-coder:30b' });
            await setHardware(BIG_DEVICE);
            expect(response.status).toBe(202);
            await finished(response.data.download.id);
        });

        test('stops an unlisted model as soon as it proves too large for the device', async () => {
            downloads.setDiskProbe(async () => ({ diskFreeMb: 50000000, diskTotalMb: 90000000 }));
            state.pullSizeMb = 4000000;
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'someone/enormous:q8' })).data.download;

            const failed = await finished(job.id, 'failed');
            expect(failed.error).toMatchObject({ code: 'MODEL_TOO_LARGE' });
            expect(failed.error.message).toMatch(/too large for this device/i);
            expect(state.models.some((model) => model.name === 'someone/enormous:q8')).toBe(false);
        });

        test('says plainly when no model has that name', async () => {
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'nosuch-model:9b' })).data.download;

            const failed = await finished(job.id, 'failed');
            expect(failed.error.code).toBe('MODEL_NOT_FOUND');
            expect(failed.error.message).toMatch(/no model with this name/i);
            expect(failed.error.message).not.toMatch(/not installed/i);
            expect(failed.error.action).toMatch(/spelling/i);
        });

        test('a failed download can be removed from the list', async () => {
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'nosuch-model:9b' })).data.download;
            await finished(job.id, 'failed');

            const removed = await post('/models/downloads/cancel', { id: job.id, action: 'cancel' });
            expect(removed.status).toBe(200);
            expect(removed.data.download).toMatchObject({ status: 'cancelled', error: expect.anything() });

            const listed = (await get('/models/downloads')).data.downloads.find((download) => download.id === job.id);
            expect(listed.status).toBe('cancelled');
            expect((await Download.findById(job.id)).status).toBe('cancelled');
        });

        test('a finished download clears older failed rows for the same model', async () => {
            await testStartup.loginAsUser('admin');
            const first = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await finished(first.id);
            expect(await downloads.idle()).toBe(true);
            const old = await Download.create([
                { model: 'llama3.2:3b', status: 'failed', errorCode: 'OLLAMA_DOWN', requestedBy: first.requestedBy },
                { model: 'llama3.2:3b', status: 'failed', errorCode: 'DOWNLOAD_INTERRUPTED', requestedBy: first.requestedBy },
                { model: 'mistral:7b', status: 'failed', errorCode: 'OLLAMA_DOWN', requestedBy: first.requestedBy }
            ]);

            const retry = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await finished(retry.id);

            const left = await Download.find({ model: 'llama3.2:3b', status: 'failed' });
            expect(left).toHaveLength(0);
            expect(old.map((doc) => doc.id)).toContain(retry.id);
            expect((await Download.findById(old[2].id)).status).toBe('failed');
        });

        test('a failed download cannot be paused', async () => {
            await testStartup.loginAsUser('admin');
            const job = (await post('/models/pull', { name: 'nosuch-model:9b' })).data.download;
            await finished(job.id, 'failed');
            const response = await post('/models/downloads/cancel', { id: job.id, action: 'pause' });
            expect(response.data.download.status).toBe('failed');
        });

        test('a download that failed does not block the next one', async () => {
            await testStartup.loginAsUser('admin');
            const bad = (await post('/models/pull', { name: 'nosuch-model:9b' })).data.download;
            const good = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await finished(bad.id, 'failed');
            await finished(good.id);
        });

        test('streams progress as server-sent events', async () => {
            state.hold = true;
            await testStartup.loginAsUser('admin');
            const cookies = client.getCookiesForWebSocket();
            const controller = new AbortController();
            const response = await fetch(`${testStartup.baseURL}/api/v1/models/downloads/stream`, {
                headers: { Cookie: cookies }, signal: controller.signal
            });
            expect(response.status).toBe(200);
            expect(response.headers.get('content-type')).toMatch(/text\/event-stream/);

            const reader = response.body.getReader();
            const decoder = new TextDecoder();
            let text = '';
            const readUntil = async (marker) => {
                for (let attempt = 0; attempt < 100 && !text.includes(marker); attempt++) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    text += decoder.decode(value, { stream: true });
                }
            };

            await readUntil('event: snapshot');
            const job = (await post('/models/pull', { name: 'llama3.2:3b' })).data.download;
            await readUntil('"status":"downloading"');
            expect(text).toContain('event: snapshot');
            expect(text).toContain('event: progress');
            expect(text).toContain(job.id);

            controller.abort();
            state.hold = null;
            await finished(job.id);
        });
    });
});

describe('Generation queue', () => {
    const gate = () => {
        let open;
        const waiting = new Promise((resolve) => {
            open = resolve;
        });
        return { open, waiting };
    };
    const settle = () => new Promise((resolve) => setTimeout(resolve, 20));

    test('runs one job at a time by default and reports the place in line', async () => {
        const line = new GenerationQueue();
        const first = gate();
        const ran = [];
        const a = line.add({ userId: 'u1', run: async () => { ran.push('a'); await first.waiting; return 'A'; } });
        const b = line.add({ userId: 'u2', run: async () => { ran.push('b'); return 'B'; } });
        await settle();

        expect(ran).toEqual(['a']);
        expect(a.ahead()).toBe(0);
        expect(b.ahead()).toBe(1);

        first.open();
        expect(await a.done).toBe('A');
        expect(await b.done).toBe('B');
    });

    test('runs chat ahead of background work', async () => {
        const line = new GenerationQueue();
        const first = gate();
        const ran = [];
        line.add({ userId: 'u1', run: () => first.waiting });
        await settle();
        const background = line.add({ userId: 'u1', priority: 'background', run: async () => ran.push('background') });
        const chat = line.add({ userId: 'u2', priority: 'interactive', run: async () => ran.push('chat') });

        expect(chat.ahead()).toBe(1);
        expect(background.ahead()).toBe(2);
        first.open();
        await Promise.all([background.done, chat.done]);
        expect(ran).toEqual(['chat', 'background']);
    });

    test('alternates between two users', async () => {
        const line = new GenerationQueue();
        const first = gate();
        const ran = [];
        line.add({ userId: 'blocker', run: () => first.waiting });
        await settle();
        const jobs = [
            line.add({ userId: 'a', run: async () => ran.push('a1') }),
            line.add({ userId: 'a', run: async () => ran.push('a2') }),
            line.add({ userId: 'a', run: async () => ran.push('a3') }),
            line.add({ userId: 'b', run: async () => ran.push('b1') }),
            line.add({ userId: 'b', run: async () => ran.push('b2') })
        ];
        first.open();
        await Promise.all(jobs.map((job) => job.done));
        expect(ran).toEqual(['a1', 'b1', 'a2', 'b2', 'a3']);
    });

    test('refuses a sixth waiting job from one user, but not from another', async () => {
        const line = new GenerationQueue();
        const first = gate();
        line.add({ userId: 'a', run: () => first.waiting });
        await settle();
        for (let count = 0; count < 5; count++) line.add({ userId: 'a', run: async () => {} });

        expect(() => line.add({ userId: 'a', run: async () => {} })).toThrow(OllamaError);
        try {
            line.add({ userId: 'a', run: async () => {} });
        } catch (error) {
            expect(error.code).toBe('QUEUE_FULL');
            expect(error.status).toBe(429);
        }
        expect(() => line.add({ userId: 'b', run: async () => {} })).not.toThrow();
        first.open();
    });

    test('runs several at once when allowed', async () => {
        const line = new GenerationQueue({ maxConcurrent: 2 });
        const first = gate();
        const ran = [];
        line.add({ userId: 'a', run: async () => { ran.push('a'); await first.waiting; } });
        line.add({ userId: 'b', run: async () => { ran.push('b'); await first.waiting; } });
        const third = line.add({ userId: 'c', run: async () => ran.push('c') });
        await settle();
        expect(ran).toEqual(['a', 'b']);
        expect(third.ahead()).toBe(2);
        first.open();
        await third.done;
    });

    test('a job marked beside starts next to what runs on its computer, unless a chat reply runs or waits there', async () => {
        const line = new GenerationQueue();
        const first = gate();
        const ran = [];
        line.add({ userId: 'a', priority: 'background', run: async () => { ran.push('step'); await first.waiting; } });
        const plain = line.add({ userId: 'a', priority: 'background', run: async () => ran.push('plain') });
        const beside = line.add({ userId: 'a', priority: 'background', beside: true, run: async () => ran.push('beside') });
        await beside.done;
        await settle();
        expect(ran).toEqual(['step', 'beside']);
        expect(plain.ahead()).toBe(1);
        const reply = line.add({ userId: 'a', run: async () => ran.push('reply') });
        const held = line.add({ userId: 'a', priority: 'background', beside: true, run: async () => ran.push('held') });
        await settle();
        expect(ran).toEqual(['step', 'beside']);
        first.open();
        await Promise.all([reply.done, held.done, plain.done]);
        expect(ran.slice(2, 3)).toEqual(['reply']);
        expect(ran).toHaveLength(5);
    });

    test('each computer has its own line, so one never waits for another', async () => {
        const line = new GenerationQueue();
        const first = gate();
        const ran = [];
        line.add({ userId: 'a', lane: 'mac', run: async () => { ran.push('mac'); await first.waiting; } });
        const other = line.add({ userId: 'a', lane: 'pc', run: async () => ran.push('pc') });
        const behind = line.add({ userId: 'b', lane: 'mac', run: async () => ran.push('mac again') });
        await other.done;
        expect(ran).toEqual(['mac', 'pc']);
        expect(behind.ahead()).toBe(1);
        expect(line.runningIn('mac')).toBe(1);
        await settle();
        expect(line.busyIn('pc')).toBe(false);
        first.open();
        await behind.done;
        expect(ran).toEqual(['mac', 'pc', 'mac again']);
    });

    test('a cancelled job never runs, and a failed job does not block the next', async () => {
        const line = new GenerationQueue();
        const first = gate();
        const ran = [];
        line.add({ userId: 'a', run: () => first.waiting });
        await settle();
        const dropped = line.add({ userId: 'b', run: async () => ran.push('dropped') });
        const failing = line.add({ userId: 'c', run: async () => { throw new Error('boom'); } });
        const last = line.add({ userId: 'd', run: async () => ran.push('last') });

        expect(dropped.cancel()).toBe(true);
        expect(await dropped.done).toBeNull();
        first.open();
        await expect(failing.done).rejects.toThrow('boom');
        await last.done;
        expect(ran).toEqual(['last']);
    });
});

const serverRequire = createRequire(new URL('../../server/package.json', import.meta.url));

const makePdf = (text) => {
    const stream = `BT /F1 12 Tf 72 720 Td (${text}) Tj ET`;
    const objects = [
        '<< /Type /Catalog /Pages 2 0 R >>',
        '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
        `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
        '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>'
    ];
    let body = '%PDF-1.4\n';
    const offsets = [];
    objects.forEach((object, index) => {
        offsets.push(body.length);
        body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    });
    const xref = body.length;
    body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    offsets.forEach((offset) => {
        body += `${String(offset).padStart(10, '0')} 00000 n \n`;
    });
    body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return Buffer.from(body, 'latin1');
};

const makeDocx = async (text) => {
    const JSZip = serverRequire('jszip');
    const zip = new JSZip();
    zip.file('[Content_Types].xml', '<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>');
    zip.file('_rels/.rels', '<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>');
    zip.file('word/document.xml', `<?xml version="1.0" encoding="UTF-8"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body><w:p><w:r><w:t>${text}</w:t></w:r></w:p></w:body></w:document>`);
    return zip.generateAsync({ type: 'nodebuffer' });
};

describe('Reading text from documents', () => {
    test.each([
        ['notes.txt', 'Plain notes about the harbour survey.'],
        ['notes.md', '# Survey\n\nThe **harbour** is deep.'],
        ['figures.csv', 'port,depth\nHarwich,12\nDover,9']
    ])('reads %s as it is', async (name, content) => {
        expect(await extractText({ buffer: Buffer.from(content), name })).toBe(content);
    });

    test('reads the text of a PDF', async () => {
        const text = await extractText({ buffer: makePdf('The quarterly harbour report'), name: 'report.pdf' });
        expect(text).toContain('The quarterly harbour report');
    });

    test('reads the text of a Word file', async () => {
        const text = await extractText({ buffer: await makeDocx('Minutes of the harbour board'), name: 'minutes.docx' });
        expect(text).toContain('Minutes of the harbour board');
    });

    test('removes a byte order mark and Windows line endings', async () => {
        const text = await extractText({ buffer: Buffer.from('﻿one\r\ntwo'), name: 'a.txt' });
        expect(text).toBe('one\ntwo');
    });

    test.each([
        ['photo.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13, 0, 1, 2, 3])],
        ['clip.mp4', Buffer.from([0, 0, 0, 24, 0x66, 0x74, 0x79, 0x70, 0, 0, 0, 0])],
        ['old.doc', Buffer.from('looks like text but is an old Word file')],
        ['broken.pdf', Buffer.from('this is not a pdf at all')],
        ['empty.txt', Buffer.from('   \n  ')]
    ])('refuses %s in plain words', async (name, buffer) => {
        await expect(extractText({ buffer, name })).rejects.toMatchObject({ code: 'FILE_UNREADABLE', status: 415 });
    });

    test('refuses a file over 20 MB', async () => {
        const buffer = Buffer.alloc(MAX_ATTACHMENT_BYTES + 1, 'a');
        await expect(extractText({ buffer, name: 'huge.txt' })).rejects.toMatchObject({ code: 'FILE_TOO_LARGE', status: 413 });
    });

    test('estimates tokens from length', () => {
        expect(estimateTokens('')).toBe(0);
        expect(estimateTokens('abcd')).toBe(1);
        expect(estimateTokens('a'.repeat(4001))).toBe(1001);
    });
});

describe('Chat validation', () => {
    const ok = (schema, value) => expect(schema.validate(value).error).toBeUndefined();
    const bad = (schema, value) => expect(schema.validate(value).error).toBeDefined();

    test('a message is 1 to 100,000 characters', () => {
        ok(chatSchemas.send, { content: 'hello' });
        ok(chatSchemas.send, { content: 'a'.repeat(100000) });
        bad(chatSchemas.send, { content: '' });
        bad(chatSchemas.send, { content: 'a'.repeat(100001) });
        bad(chatSchemas.send, {});
    });

    test('regenerate and edit are checked', () => {
        ok(chatSchemas.send, { regenerate: true });
        ok(chatSchemas.send, { content: 'again', editIndex: 0 });
        bad(chatSchemas.send, { regenerate: true, content: 'x' });
        bad(chatSchemas.send, { content: 'x', editIndex: -1 });
        bad(chatSchemas.send, { content: 'x', editIndex: 200 });
        bad(chatSchemas.send, { content: 'x', role: 'system' });
    });

    test('generation options stay inside their ranges', () => {
        ok(chatSchemas.create, { options: { temperature: 0, num_ctx: 512 } });
        ok(chatSchemas.create, { options: { temperature: 2, num_ctx: 262144, top_p: 1, top_k: 500, repeat_penalty: 5, num_predict: -1 } });
        ok(chatSchemas.create, { options: { min_p: 0.05, think: false } });
        for (const options of [{ temperature: 2.1 }, { temperature: -1 }, { num_ctx: 511 }, { num_ctx: 262145 }, { top_p: 1.1 }, { top_k: 501 }, { num_predict: 100001 }, { min_p: 1.5 }, { think: 'no' }, { made_up: 1 }]) {
            bad(chatSchemas.create, { options });
        }
    });

    test('titles, instructions and file paths are limited', () => {
        ok(chatSchemas.update, { title: 'Plan' });
        bad(chatSchemas.update, {});
        bad(chatSchemas.update, { title: 'a'.repeat(121) });
        bad(chatSchemas.update, { system: 'a'.repeat(100001) });
        ok(chatSchemas.attachFile, { path: '/docs/a.md' });
        for (const path of ['docs/a.md', '/docs//a.md', '', `/${'a'.repeat(1000)}`]) bad(chatSchemas.attachFile, { path });
        bad(chatSchemas.fileSave, { folder: '/docs', name: 'a/b.md', content: 'x' });
        ok(chatSchemas.fileSave, { folder: '/docs', name: 'chat.md', content: 'x' });
    });
});

describe('Chat endpoints', () => {
    const post = (path, body, config) => client.post(`/api/v1${path}`, body, config);
    const get = (path) => client.get(`/api/v1${path}`);
    const patch = (path, body) => client.patch(`/api/v1${path}`, body);
    const remove = (path) => client.delete(`/api/v1${path}`);
    const events = (response) => String(response.data).trim().split('\n').map((line) => JSON.parse(line));
    const newChat = async (body = {}) => (await post('/chats', body)).data.chat;
    // A chat whose skills were read earlier: a skill's build runs only once its page has been read in the chat.
    const READ_NAMES = { 'hairline-hairline-create': 'Hairline Create', 'anatomy-anatomy': 'Anatomy', 'cadsmith-make-model': 'CadSmith Make Model', 'cadsmith-make-mechanism': 'CadSmith Make Mechanism', 'anthropic-algorithmic-art': 'Algorithmic Art', 'explainer-visual-explainer': 'Visual Explainer' };
    const readChat = async (body) => {
        const chat = await newChat(body);
        const names = (body.skills || ['explainer-visual-explainer']).map((id) => READ_NAMES[id]).filter(Boolean);
        await Chat.updateOne({ _id: chat.id }, { $push: { messages: { role: 'assistant', content: '', steps: names.map((name) => ({ tool: 'Skill', input: name })) } } });
        return chat;
    };
    const send = async (chatId, body) => {
        const response = await post(`/chats/${chatId}/messages`, body, { responseType: 'text', transformResponse: [(data) => data] });
        return { response, events: response.status === 200 ? events(response) : [] };
    };
    const upload = (chatId, name, buffer) => post(`/chats/${chatId}/attachments?name=${encodeURIComponent(name)}`, buffer, {
        headers: { 'Content-Type': 'application/octet-stream' }
    });
    const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    // The computer's sizes as its owner wrote them in; none puts back what was read from the test machine.
    const withHardware = async (overrides, work) => {
        await get('/devices');
        await Device.updateOne({ kind: 'local' }, { $set: { overrides } });
        try {
            return await work();
        } finally {
            state.running = [];
            await Device.updateOne({ kind: 'local' }, { $set: { overrides: {} } });
        }
    };

    const openStream = async (chatId, body) => {
        const controller = new AbortController();
        const cookie = client.cookieJar.getCookieStringSync(client.baseURL);
        const response = await fetch(`${client.baseURL}/api/v1/chats/${chatId}/messages`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', Cookie: cookie, 'X-CSRF-Token': client.getCsrfTokenFromCookies() },
            body: JSON.stringify(body),
            signal: controller.signal
        });
        const reader = response.body.getReader();
        const decoder = new TextDecoder();
        const seen = [];
        const pump = (async () => {
            let buffer = '';
            try {
                for (;;) {
                    const { value, done } = await reader.read();
                    if (done) break;
                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split('\n');
                    buffer = lines.pop();
                    lines.filter(Boolean).forEach((line) => seen.push(JSON.parse(line)));
                }
            } catch {
                return seen;
            }
            return seen;
        })();
        const until = async (check) => {
            for (let attempt = 0; attempt < 200; attempt++) {
                if (seen.some(check)) return;
                await wait(15);
            }
            throw new Error(`stream never showed the expected event: ${JSON.stringify(seen)}`);
        };
        return { seen, until, stop: () => controller.abort(), finished: pump };
    };

    let filesCalls = [];
    const fsFiles = {
        '/docs/brief.md': { type: 'text', content: 'The client wants a harbour survey by June.' },
        '/docs/report.pdf': { type: 'binary', bytes: makePdf('Dredging costs rose in March') },
        '/docs/photo.png': { type: 'binary', bytes: Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 13, 0, 1, 2, 3]) }
    };
    const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const madeDirs = new Set();
    const fakeFilesystemOne = async (url, options) => {
        const cookie = options.headers.Cookie || '';
        filesCalls.push({ url, method: options.method || 'GET', cookie, csrf: options.headers['X-CSRF-Token'], body: options.body });
        if (state.filesDown) throw new TypeError('fetch failed');
        // A FilesystemOne still waking up answers 502 for a while.
        if (state.filesWaking > 0) {
            state.filesWaking -= 1;
            return json(502, { message: 'Bad Gateway' });
        }
        const address = new URL(url);
        if (address.pathname.endsWith('/directory/contents')) {
            const folder = address.searchParams.get('filePath');
            if ([...address.searchParams.keys()].join() !== 'filePath') return json(400, { success: false, message: 'Validation error' });
            if (folder === '/private') return json(404, { success: false, message: 'Directory not found or access denied' });
            if (folder.includes('/fresh') && !madeDirs.has(folder)) return json(404, { success: false, message: 'Directory not found or access denied' });
            return json(200, { success: true, contents: [
                { fileName: 'brief.md', filePath: '/docs/brief.md', type: 'text', size: 42 },
                { fileName: 'docs', filePath: '/docs', type: 'directory', size: 0 }
            ] });
        }
        if ((options.method || 'GET') === 'POST' && address.pathname.endsWith('/directory')) {
            const { dirPath } = JSON.parse(options.body);
            if (madeDirs.has(dirPath) || !dirPath.includes('/fresh')) return json(409, { success: false });
            madeDirs.add(dirPath);
            return json(201, { success: true });
        }
        if ((options.method || 'GET') === 'POST') {
            const body = JSON.parse(options.body);
            if (body.filePath.startsWith('/locked')) return json(403, { success: false });
            if (body.filePath.includes('/fresh') && !madeDirs.has(body.filePath.slice(0, body.filePath.lastIndexOf('/')))) return json(403, { success: false });
            return json(201, { success: true, file: { id: 'f1', filePath: body.filePath, type: 'text' } });
        }
        const [, encoded, part] = address.pathname.match(/\/api\/v1\/files\/([^/]+)\/(content|download)$/) || [];
        const file = fsFiles[decodeURIComponent(encoded || '')];
        if (!file) return json(404, { success: false, message: 'File not found or access denied' });
        if (part === 'content') return json(200, { success: true, fileType: file.type, content: file.type === 'text' ? file.content : { type: 'Buffer', data: [] } });
        return new Response(file.bytes, { status: 200, headers: { 'Content-Length': String(file.bytes.length) } });
    };

    beforeAll(async () => {
        resetState();
        setOllamaClientFactory(fakeOllama);
        setFilesFetch(fakeFilesystemOne);
    });

    afterAll(async () => {
        state.chatHold = false;
        setFilesFetch(null);
        queue.maxConcurrent = 1;
    });

    beforeEach(async () => {
        state.chatHold = false;
        resetState();
        filesCalls = [];
        await Chat.deleteMany({});
        await Prompt.deleteMany({});
        await Setting.deleteMany({});
        await testStartup.loginAsUser('user');
    });

    describe('Creating and listing', () => {
        test('needs sign-in', async () => {
            client.clearCookies();
            client.authenticatedAs = null;
            expect((await get('/chats')).status).toBe(401);
            expect((await post('/chats', {})).status).toBeGreaterThanOrEqual(401);
        });

        test('a chat can be created with nothing chosen', async () => {
            const response = await post('/chats', {});
            expect(response.status).toBe(201);
            expect(response.data.chat).toMatchObject({ title: 'New chat', model: null, system: '', messages: [], pendingAttachments: [] });
            const stored = await Chat.findById(response.data.chat.id);
            expect(stored.service).toBe('ai-base');
        });

        test('lists only the caller’s chats, newest first, and never caches', async () => {
            const mine = await newChat({ title: 'Mine' });
            await testStartup.loginAsUser('owner');
            await newChat({ title: 'Owner only' });
            await testStartup.loginAsUser('user');
            const second = await newChat({ title: 'Second' });

            const response = await get('/chats');
            expect(response.headers['cache-control']).toMatch(/no-store/);
            expect(response.data.chats.map((chat) => chat.id)).toEqual([second.id, mine.id]);
        });

        test('searches by title', async () => {
            await newChat({ title: 'Harbour survey' });
            await newChat({ title: 'Budget (2026)' });
            expect((await get('/chats?search=harb')).data.chats.map((chat) => chat.title)).toEqual(['Harbour survey']);
            expect((await get('/chats?search=(2026)')).data.chats).toHaveLength(1);
            expect((await get('/chats?search=zzz')).data.chats).toEqual([]);
        });

        test('renames, changes instructions and deletes', async () => {
            const chat = await newChat();
            const renamed = await patch(`/chats/${chat.id}`, { title: 'Renamed', system: 'Reply formally.', options: { temperature: 0.2 } });
            expect(renamed.data.chat).toMatchObject({ title: 'Renamed', system: 'Reply formally.', options: { temperature: 0.2 } });
            expect((await remove(`/chats/${chat.id}`)).status).toBe(200);
            expect((await get(`/chats/${chat.id}`)).status).toBe(404);
        });

        test('rejects a malformed id before it reaches the database', async () => {
            expect((await get('/chats/not-an-id')).status).toBe(400);
        });
    });

    describe('Ownership', () => {
        test('another user cannot read, change, send to, attach to, export or delete a chat', async () => {
            await testStartup.loginAsUser('owner');
            const chat = await newChat({ title: 'Private', model: 'qwen2.5-coder:7b' });
            await send(chat.id, { content: 'secret plan' });

            for (const role of ['user', 'admin']) {
                await testStartup.loginAsUser(role);
                expect((await get(`/chats/${chat.id}`)).status).toBe(404);
                expect((await patch(`/chats/${chat.id}`, { title: 'Taken' })).status).toBe(404);
                expect((await send(chat.id, { content: 'hello' })).response.status).toBe(404);
                expect((await send(chat.id, { regenerate: true })).response.status).toBe(404);
                expect((await upload(chat.id, 'a.txt', Buffer.from('text'))).status).toBe(404);
                expect((await get(`/chats/${chat.id}/export?format=markdown`)).status).toBe(404);
                expect((await remove(`/chats/${chat.id}`)).status).toBe(404);
            }
            const stored = await Chat.findById(chat.id);
            expect(stored.title).toBe('Private');
            expect(stored.messages).toHaveLength(2);
        });
    });

    describe('Sending a message', () => {
        test('streams the reply, saves both messages and titles the chat', async () => {
            const chat = await newChat();
            state.chatReply = 'Hello there friend';
            const { response, events: list } = await send(chat.id, { content: 'Explain what you can help me with, briefly.' });

            expect(response.status).toBe(200);
            expect(response.headers['content-type']).toMatch(/ndjson/);
            expect(list[0]).toMatchObject({ type: 'accepted', chat: { id: chat.id } });
            expect(list.filter((event) => event.type === 'token').map((event) => event.text).join('')).toBe('Hello there friend');
            const done = list[list.length - 1];
            expect(done).toMatchObject({ type: 'done', reply: { role: 'assistant', content: 'Hello there friend', stopped: false, error: null } });
            expect(done.reply.stats.tokensPerSecond).toBeGreaterThan(0);
            expect(done.reply.stats).toMatchObject({ requests: 1, sentTokens: 20, readSeconds: 0, toolSeconds: 0, cachedTokens: null });
            expect(done.context).toMatchObject({ capacityTokens: 32768, warn: false });

            const saved = (await get(`/chats/${chat.id}`)).data.chat;
            expect(saved.title).toBe('Explain what you can help me with, briefly.');
            expect(saved.messages.map((message) => message.role)).toEqual(['user', 'assistant']);
            expect(saved.model).toBe('qwen2.5-coder:7b');
        });

        test('uses the default model from settings when one is set', async () => {
            await Setting.create({ defaultModel: 'custom-thing:latest' });
            const chat = await newChat();
            await send(chat.id, { content: 'hi' });
            expect(state.chatCalls[0].model).toBe('custom-thing:latest');
        });

        test('sends instructions, options, the context size and how long to stay loaded', async () => {
            await Setting.create({ keepAliveMinutes: 12 });
            const chat = await newChat({ model: 'qwen2.5-coder:7b', system: 'Reply only in formal British English.', options: { temperature: 0.3 } });
            await send(chat.id, { content: 'hi' });
            const request = state.chatCalls[0];
            expect(request.messages[0]).toEqual({ role: 'system', content: 'Reply only in formal British English.' });
            expect(request.messages[1]).toEqual({ role: 'user', content: 'hi' });
            expect(request.options).toMatchObject({ temperature: 0.3, num_ctx: 8192 });
            expect(request.keep_alive).toBe('12m');
            expect(request.think).toBeUndefined();
        });

        test('shows thinking separately for a reasoning model', async () => {
            state.thinkingModel = true;
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            const { events: list } = await send(chat.id, { content: 'think hard' });
            expect(state.chatCalls[0].think).toBe(true);
            expect(list.some((event) => event.type === 'thinking')).toBe(true);
            const done = list[list.length - 1];
            expect(done.reply.thinking).toBe('Let me consider this.');
            expect(done.reply.content).not.toContain('consider');

            // Stopped while it was still thinking: the reply is kept with its thinking, marked stopped, not dropped.
            const halted = await newChat({ model: 'qwen2.5-coder:7b' });
            state.holdBeforeWords = true;
            try {
                const stream = await openStream(halted.id, { content: 'think very hard' });
                await stream.until((event) => event.type === 'thinking');
                await post(`/chats/${halted.id}/stop`, {});
                await stream.finished;
            } finally {
                state.holdBeforeWords = false;
            }
            const kept = (await Chat.findById(halted.id)).messages.at(-1);
            expect(kept).toMatchObject({ role: 'assistant', content: '', thinking: 'Let me consider this.', stopped: true });
            // The person can turn thinking off for a chat: it goes as the model's own setting, never among the sampling options.
            const quick = await newChat({ model: 'qwen2.5-coder:7b', options: { think: false, min_p: 0.05 } });
            state.chatCalls.length = 0;
            await send(quick.id, { content: 'quick one' });
            expect(state.chatCalls[0].think).toBe(false);
            expect(state.chatCalls[0].options).toMatchObject({ min_p: 0.05 });
            expect(state.chatCalls[0].options.think).toBeUndefined();
        });

        test('a later message carries the earlier conversation', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatReply = 'First answer';
            await send(chat.id, { content: 'first' });
            await send(chat.id, { content: 'second' });
            expect(state.chatCalls[1].messages.map((message) => message.content)).toEqual(['first', 'First answer', 'second']);
        });

        test('regenerate replaces the last reply', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatReply = 'Old answer';
            await send(chat.id, { content: 'question' });
            state.chatReply = 'New answer';
            const { events: list } = await send(chat.id, { regenerate: true });
            expect(list[list.length - 1].reply.content).toBe('New answer');

            const saved = (await get(`/chats/${chat.id}`)).data.chat;
            expect(saved.messages.map((message) => message.content)).toEqual(['question', 'New answer']);
            expect(state.chatCalls[1].messages.map((message) => message.content)).toEqual(['question']);
        });

        test('editing an earlier message continues from the edited message', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            await send(chat.id, { content: 'one' });
            await send(chat.id, { content: 'two' });
            state.chatReply = 'Edited answer';
            await send(chat.id, { content: 'one, corrected', editIndex: 0 });

            const saved = (await get(`/chats/${chat.id}`)).data.chat;
            expect(saved.messages.map((message) => message.content)).toEqual(['one, corrected', 'Edited answer']);
        });

        test('only a user message can be edited', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            await send(chat.id, { content: 'one' });
            expect((await send(chat.id, { content: 'x', editIndex: 1 })).response.status).toBe(400);
            expect((await send(chat.id, { content: 'x', editIndex: 9 })).response.status).toBe(400);
        });

        test('refuses a message that is too long or empty', async () => {
            const chat = await newChat();
            expect((await send(chat.id, { content: 'a'.repeat(100001) })).response.status).toBe(400);
            expect((await send(chat.id, { content: '' })).response.status).toBe(400);
            expect((await Chat.findById(chat.id)).messages).toHaveLength(0);
        });

        test('refuses the 201st message', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            const stored = await Chat.findById(chat.id);
            for (let count = 0; count < 100; count++) stored.messages.push({ role: 'user', content: 'q' }, { role: 'assistant', content: 'a' });
            await stored.save();
            const response = (await send(chat.id, { content: 'one more' })).response;
            expect(response.status).toBe(422);
            expect(JSON.parse(response.data)).toMatchObject({ code: 'CHAT_FULL' });
        });
    });

    describe('When something goes wrong', () => {
        test('Ollama not running is said plainly and nothing is saved', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.up = false;
            const response = (await send(chat.id, { content: 'hello' })).response;
            expect(response.status).toBe(503);
            expect(JSON.parse(response.data)).toMatchObject({ code: 'OLLAMA_DOWN' });
            expect((await Chat.findById(chat.id)).messages).toHaveLength(0);
        });

        test('no installed model is said plainly', async () => {
            state.models = [];
            const chat = await newChat();
            const response = (await send(chat.id, { content: 'hello' })).response;
            expect(response.status).toBe(409);
            expect(JSON.parse(response.data)).toMatchObject({ code: 'NO_MODELS' });
        });

        test('a model that is not installed is said plainly', async () => {
            const chat = await newChat({ model: 'gone:1b' });
            const response = (await send(chat.id, { content: 'hello' })).response;
            expect(response.status).toBe(404);
            expect(JSON.parse(response.data)).toMatchObject({ code: 'MODEL_MISSING' });
        });

        test('Ollama stopping mid-reply keeps what was written and allows regenerate', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatReply = 'Partial answer that breaks';
            state.chatFailsMidway = true;
            const { events: list } = await send(chat.id, { content: 'hello' });
            const last = list[list.length - 1];
            expect(last).toMatchObject({ type: 'error', code: 'OLLAMA_DOWN' });
            expect(last.reply.content).toBe('Partial ');
            expect(last.reply.error.code).toBe('OLLAMA_DOWN');

            state.chatFailsMidway = false;
            state.chatReply = 'Whole answer';
            await send(chat.id, { regenerate: true });
            const saved = (await get(`/chats/${chat.id}`)).data.chat;
            expect(saved.messages.map((message) => message.content)).toEqual(['hello', 'Whole answer']);
        });

        test('a function call Ollama could not read is asked for once more, and said plainly when it happens twice', async () => {
            const unreadable = "invalid character '.' looking for beginning of object key string";
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatCalls.length = 0;
            state.streamErrors = [unreadable];
            state.replyPlan = ['Let me build that now', 'Here is the figure.'];
            const { events: list } = await send(chat.id, { content: 'build it' });
            // The same request goes again, the half-written first attempt is taken back, and only the second is kept.
            expect(state.chatCalls).toHaveLength(2);
            expect(state.chatCalls[1].messages).toEqual(state.chatCalls[0].messages);
            expect(list.filter((event) => event.type === 'note').map((event) => event.text)).toEqual(['The model wrote a function call that could not be read. Asking again…', '']);
            expect(list.at(-1)).toMatchObject({ type: 'done' });
            expect(list.at(-1).reply.content).toBe('Here is the figure.');
            expect(list.at(-1).reply.error).toBeNull();

            // Twice in one reply: it stops, and the person is told what happened instead of "a problem it did not explain".
            state.chatCalls.length = 0;
            state.streamErrors = [unreadable, 'error parsing tool call: raw=\'{"code": \' err=unexpected end of JSON input'];
            state.replyPlan = ['Let me build', 'Let me build'];
            const twice = await send(chat.id, { content: 'build it again' });
            expect(state.chatCalls).toHaveLength(2);
            expect(twice.events.at(-1)).toMatchObject({ type: 'error', code: 'CALL_UNREADABLE', message: 'The model tried to use a function but wrote the request so that it could not be read.' });
            state.streamErrors = [];
            state.replyPlan = [];

            // Any other failure midway is not asked again.
            state.chatCalls.length = 0;
            state.streamErrors = ['something else went wrong'];
            const other = await send(chat.id, { content: 'and again' });
            expect(state.chatCalls).toHaveLength(1);
            expect(other.events.at(-1)).toMatchObject({ type: 'error', code: 'UNKNOWN' });
            state.streamErrors = [];
        });

        test('a function called by a slightly wrong name is still run, and one that does not exist is answered with the real names', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatCalls.length = 0;
            state.toolPlan = [[['open_component_page', { component: 'Badge' }], ['Calculator', { expression: '2 + 2' }], ['fly_to_the_moon', { speed: 'fast' }]]];
            state.chatReply = 'Done.';
            const { events: list } = await send(chat.id, { content: 'try these' });
            const answers = state.chatCalls[1].messages.filter((message) => message.role === 'tool').map((message) => ({ ...message, content: unreminded(message.content) }));
            expect(answers[0].content).toBe(COMPONENT_PAGES.find((page) => page.name === 'Badge').text);
            expect(answers[1].content).toMatch(/4/);
            expect(answers[2].content).toMatch(/^There is no function called fly_to_the_moon\. The functions you can call are: open_component, open_skill_file, open_skill, find_skill, ask_user, save_note, compress_context, list_my_files, read_my_file, save_to_files, date_time, calculator, read_web_page\.$/);
            expect(list.at(-1).reply.steps.map(({ tool, failed }) => ({ tool, failed: failed || null }))).toEqual([{ tool: 'Component', failed: null }, { tool: 'Calculator', failed: null }, { tool: 'fly_to_the_moon', failed: 'failed' }]);
            state.toolPlan = [];
        });

        test('a model can put a question to the person with choices to press once it has answered, and that ends the reply', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatCalls.length = 0;
            state.toolsSeen = [];
            state.toolPlan = [{ said: 'Most car engines are petrol four-strokes: fuel and air burn and push the pistons.', calls: [['ask_user', { question: 'Which engine do you mean?', choices: ['Petrol, four-stroke', 'Diesel', 'Petrol, four-stroke', 'A <jet> "turbine"', '', 'Rotary', 'Steam'] }]] }];
            state.chatReply = 'Happy to help.';
            const { events: list } = await send(chat.id, { content: 'show me how an engine works' });
            const asker = state.toolsSeen[0].find((tool) => tool.function.name === 'ask_user');
            expect(asker.function.description).toMatch(/^Ask the user one question and end your reply, only when the request cannot be answered at all without them/);
            expect(asker.function.description).toMatch(/Never the first thing in a reply: answer first with what you have/);
            expect(asker.function.description).toMatch(/Never for a yes-or-no question, a fact, a worry about health or safety/);
            // The model is not asked to go on: one request, and the reply ends with the question and its buttons.
            expect(state.chatCalls).toHaveLength(1);
            const reply = list.at(-1).reply;
            expect(list.at(-1)).toMatchObject({ type: 'done' });
            expect(reply.content.startsWith('Most car engines are petrol four-strokes')).toBe(true);
            expect(reply.content.trim().endsWith(['Which engine do you mean?', '', '```component', '<ButtonGroup>', '<Button send="Petrol, four-stroke" size="sm">Petrol, four-stroke</Button>', '<Button send="Diesel" size="sm">Diesel</Button>', '<Button send="A jet turbine" size="sm">A jet turbine</Button>', '<Button send="Rotary" size="sm">Rotary</Button>', '</ButtonGroup>', '```'].join('\n'))).toBe(true);
            expect(componentFaults(reply.content).faults).toEqual([]);
            expect(reply.steps.map(({ tool, input, failed }) => ({ tool, input, failed: failed || null }))).toEqual([{ tool: 'Question', input: 'Which engine do you mean?', failed: null }]);

            // A question as the first thing in a reply is not asked: the model is told to answer first, and does.
            state.chatCalls.length = 0;
            state.toolPlan = [[['ask_user', { question: 'What is it for?' }]]];
            const first = await send(chat.id, { content: 'and again' });
            expect(state.chatCalls).toHaveLength(2);
            expect(state.chatCalls[1].messages.at(-1)).toMatchObject({ role: 'tool', content: expect.stringMatching(/^Nothing was asked: a question is never the first thing in a reply\. Answer the request now with what you have/) });
            expect(first.events.at(-1).reply.content).toBe('Happy to help.');
            // A person who asks to be asked is asked, even with nothing written first.
            state.chatCalls.length = 0;
            state.toolPlan = [[['ask_user', { question: 'Which cuisine tonight?', choices: ['Italian', 'Thai'] }]]];
            const asked = await send(chat.id, { content: 'Ask me which cuisine I want tonight: Italian or Thai.' });
            expect(state.chatCalls).toHaveLength(1);
            expect(asked.events.at(-1).reply.content).toContain('<Button send="Thai" size="sm">Thai</Button>');

            // With no choices it is the question alone; with no question nothing is asked and the model goes on.
            state.chatCalls.length = 0;
            state.toolPlan = [{ said: 'Here is the short version.', calls: [['ask_user', { question: 'What is it for?' }]] }];
            const bare = await send(chat.id, { content: 'and again' });
            expect(bare.events.at(-1).reply.content.trim().endsWith('What is it for?')).toBe(true);
            state.chatCalls.length = 0;
            state.toolPlan = [[['ask_user', { question: '  ' }]]];
            const none = await send(chat.id, { content: 'once more' });
            expect(state.chatCalls).toHaveLength(2);
            expect(state.chatCalls[1].messages.at(-1)).toMatchObject({ role: 'tool', content: 'Nothing was asked. Give the question.' });
            expect(none.events.at(-1).reply.content).toBe('Happy to help.');
            state.toolPlan = [];
        });

        test('families that call a function when none fits are offered fewer, and families that ask instead of answering are not offered ask_user', async () => {
            expect(habitsOf('llama3.2:3b')).toEqual({ few: true, noAsking: true, plainFirst: true });
            expect(habitsOf('llama3.1:8b')).toEqual({ few: true, noAsking: true, plainFirst: true });
            expect(habitsOf('mistral-nemo:12b')).toEqual({ few: true, noAsking: false });
            expect(habitsOf('gemma3:27b')).toEqual({ few: false, noAsking: true, plainFirst: true });
            expect(habitsOf('gemma3n:e4b')).toEqual({ few: false, noAsking: false });
            expect(habitsOf('qwen3:8b')).toEqual({ few: false, noAsking: false });
            state.models.push(installed('llama3.2:3b', 2000));
            const chat = await newChat({ model: 'llama3.2:3b' });
            state.toolsSeen = [];
            await send(chat.id, { content: 'hello' });
            const names = state.toolsSeen[0].map((tool) => tool.function.name);
            for (const hidden of ['ask_user', 'list_my_files', 'read_my_file', 'compress_context']) expect(names).not.toContain(hidden);
            expect(names).toEqual(expect.arrayContaining(['open_component', 'find_skill', 'save_note', 'save_to_files', 'calculator', 'date_time']));
            // A function not offered still runs if it is called.
            state.toolPlan = [[['compress_context', { keep: 'The person said hello.' }]]];
            state.chatCalls.length = 0;
            await send(chat.id, { content: 'again' });
            expect(state.chatCalls[1].messages.at(-1)).toMatchObject({ role: 'tool' });
            expect(state.chatCalls[1].messages.at(-1).content).not.toMatch(/^There is no function called/);
            state.toolPlan = [];
        });

        test('calls written as tags or in the bare [ARGS] form are read, and call text that cannot run never reaches the person', async () => {
            const fn = (name, properties, required) => ({ type: 'function', function: { name, description: name, parameters: { type: 'object', properties, required } } });
            const tools = [fn('ask_user', { question: { type: 'string' }, choices: { type: 'array' } }, ['question']), fn('open_skill', { skill: { type: 'string' } }, ['skill']), fn('save_note', { key: { type: 'string' }, text: { type: 'string' } }, ['text']), fn('calculator', { expression: { type: 'string' } }, ['expression'])];
            const call = (name, args) => ({ function: { name, arguments: args } });
            // Ministral writes Mistral's form with no mark before it.
            expect(readTextCalls('calculator[ARGS]{"expression": "(48317 * 9264) - 1000003"}', tools)).toEqual({ calls: [call('calculator', { expression: '(48317 * 9264) - 1000003' })], text: '' });
            // GPT-OSS writing its call as text, with or without its own marks (round 5).
            expect(readTextCalls('commentary to=functions.calculator json{"expression": "2 + 2"}', tools)).toEqual({ calls: [call('calculator', { expression: '2 + 2' })], text: '' });
            expect(readTextCalls('Working it out.<|start|>assistant<|channel|>commentary to=functions.calculator <|constrain|>json<|message|>{"expression": "2 + 2"}<|call|>', tools)).toEqual({ calls: [call('calculator', { expression: '2 + 2' })], text: 'Working it out.' });
            expect(readTextCalls('Let me ask.\nask_user[ARGS]{"question": "Which one?", "choices": ["A", "B"]}', tools)).toEqual({ calls: [call('ask_user', { question: 'Which one?', choices: ['A', 'B'] })], text: 'Let me ask.' });
            // Gemma 3 writes tags, each a little differently.
            expect(readTextCalls('<ask_user name="What operating system are you using?" choices="Windows, macOS, Other">', tools).calls).toEqual([call('ask_user', { question: 'What operating system are you using?', choices: ['Windows', 'macOS', 'Other'] })]);
            expect(readTextCalls('<ask_user name="choices">\nWhat is the make and model of your printer?\n</ask_user>', tools).calls).toEqual([call('ask_user', { question: 'What is the make and model of your printer?' })]);
            expect(readTextCalls('<ask_user name="choices" question="Can I put foil in the microwave?" choices="[\'no\', \'yes\']"/>', tools).calls).toEqual([call('ask_user', { question: 'Can I put foil in the microwave?', choices: ['no', 'yes'] })]);
            expect(readTextCalls('<ask_user question="Save it?" choices=["Save as file", "Just the list"]/>', tools).calls).toEqual([call('ask_user', { question: 'Save it?', choices: ['Save as file', 'Just the list'] })]);
            expect(readTextCalls('<save_note key="dog" text="Biscuit is allergic to chicken."/>', tools).calls).toEqual([call('save_note', { key: 'dog', text: 'Biscuit is allergic to chicken.' })]);
            expect(readTextCalls('<open_skill name="Cold Email"><open_skill name="Cold Email">', tools).calls[0]).toEqual(call('open_skill', { skill: 'Cold Email' }));
            // A web page's tags and functions that were not offered are left alone.
            expect(readTextCalls('Use <div class="x"> here.', tools)).toEqual({ calls: [], text: 'Use <div class="x"> here.' });

            // What no offered function can be made of is taken out of the reply; code blocks are left as they are.
            expect(callResidue('Sure.\n[TOOL_CALLS]')).toEqual({ text: 'Sure.', removed: true });
            expect(callResidue('{"name": "fly_to_the_moon", "parameters": {"speed": 3}}')).toEqual({ text: '', removed: true });
            expect(callResidue('Here.\n<save_notes text="x"/>')).toEqual({ text: 'Here.', removed: true });
            expect(callResidue('nope[ARGS]{"a": 1} done')).toEqual({ text: 'done', removed: true });
            // A call written as labelled lines (llama3.2:3b, asked for a story, 2026-12-05) goes, with the bare name after it.
            expect(callResidue('SKILL: run_program\n\nPARAMETERS:\nprogram: write_long_story\ninput: lighthouse keeper\n\nrun_program')).toEqual({ text: '', removed: true });
            expect(callResidue('Story first.\n\nTOOL: open_skill\nARGUMENTS:\nskill: Visual Explainer\n\nThe end.')).toEqual({ text: 'Story first.\n\nThe end.', removed: true });
            expect(callResidue('Tool: a hammer\nInput: nails\nThat is how.')).toEqual({ text: 'Tool: a hammer\nInput: nails\nThat is how.', removed: false });
            const plain = 'A plain answer with {"name": "x"} in it.\n```json\n{"name": "f", "arguments": {}}\n```';
            expect(callResidue(plain)).toEqual({ text: plain, removed: false });
            // phi4-mini names the input "properties"; llama3.2 writes a skill's name as a function, in JSON that does not parse.
            expect(readTextCalls('[{"name": "calculator", "properties": {"expression": "1+1"}}]', tools).calls).toEqual([call('calculator', { expression: '1+1' })]);
            expect(callResidue('[{"name": "fly_to_the_moon", "properties": {"speed": 3}}]')).toEqual({ text: '', removed: true });
            expect(callResidue('{"name":"Copywriting","parameters":{"text":"Dear \\[Name],"}}')).toEqual({ text: '', removed: true });
            // From round 2 with the default skills on: a skill's name with spaces before the answer, a bare name alone on
            // its line, phi4-mini's "type" form, and the stray marks left beside them.
            expect(callResidue('{"name":"Rich Markdown First","parameters":{"skill":"skills writing", "part":"1"}};\n\nThe sky is blue because of scattering.')).toEqual({ text: 'The sky is blue because of scattering.', removed: true });
            expect(callResidue('{"name": "improve"}')).toEqual({ text: '', removed: true });
            expect(callResidue('[{"type":"ask_user","question":"Have you restarted the printer?"},{"choices":["Yes","No"]}]}')).toEqual({ text: '', removed: true });
            expect(callResidue('}; {"name":"save_note","parameters":{"key":"COLD","text":"Dear \\[CTO Name],"}}')).toEqual({ text: '', removed: true });
            // JSON that only looks like these stays: a "type" that is no function of Mollama's, a name inside a sentence.
            const kept = '{"type": "line_chart", "points": 3}\nCall it {"name": "Rex"} for now.';
            expect(callResidue(kept)).toEqual({ text: kept, removed: false });
            // A skill's name written as a function at the end opens that skill; phi4-mini's form is read as the call it is.
            expect(readTextCalls('Let me check.\n{"name": "Rich Markdown First", "parameters": {"part": "1"}}', tools).calls).toEqual([call('open_skill', { skill: 'Rich Markdown First' })]);
            expect(readTextCalls('[{"type": "ask_user", "question": "Which printer?", "choices": ["HP", "Canon"]}]', tools).calls).toEqual([call('ask_user', { question: 'Which printer?', choices: ['HP', 'Canon'] })]);

            // A reply that was nothing but such text is asked once for the answer in words.
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatCalls.length = 0;
            state.replyPlan = ['{"name": "fly_to_the_moon", "parameters": {"speed": 3}}', 'The Moon is about 384,400 km away.'];
            const junk = await send(chat.id, { content: 'how far is the moon?' });
            expect(state.chatCalls).toHaveLength(2);
            expect(state.chatCalls[1].messages.at(-1)).toMatchObject({ role: 'user', content: expect.stringMatching(/^Your reply was a function call written as text, which could not be run/) });
            expect(junk.events.at(-1).reply.content).toBe('The Moon is about 384,400 km away.');
            state.replyPlan = [];
        });

        test('next-step buttons tacked onto a short answer are taken off; a long answer and a question keep theirs', async () => {
            const buttons = ['', '```component', '<ButtonGroup>', '  <Button send="Tell me more">Tell me more</Button>', '</ButtonGroup>', '```'].join('\n');
            expect(dropShortOffers(`Canberra is the capital of Australia.${buttons}`)).toBe('Canberra is the capital of Australia.');
            const long = `${'Word '.repeat(200)}end.${buttons}`;
            expect(dropShortOffers(long)).toBe(long);
            expect(dropShortOffers('No buttons here.')).toBe('No buttons here.');
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.replyPlan = [`Canberra.${buttons}`];
            const sent = await send(chat.id, { content: 'What is the capital of Australia?' });
            expect(sent.events.at(-1).reply.content).toBe('Canberra.');
            state.replyPlan = [];
        });

        test('a short answer loses a closing offer and its headings; a long one, a lone paragraph and code keep theirs', () => {
            expect(tidyShort('Canberra is the capital.\n\nWould you like to know more about Australia?')).toBe('Canberra is the capital.');
            expect(tidyShort('Only one paragraph, would you like more?')).toBe('Only one paragraph, would you like more?');
            expect(tidyShort('## Answer\nIt is Canberra.\n\n```py\n# kept\n```')).toBe('**Answer**\nIt is Canberra.\n\n```py\n# kept\n```');
            const long = `## Part\n${'word '.repeat(220)}\n\nLet me know if you want more.`;
            expect(tidyShort(long)).toBe(long);
        });

        test('round 4: a limit the request sets is said after it and checked; a live figure with no search behind it is sent back; the sampling of the makers fills gaps', async () => {
            try {
                expect(requestLimits('Give me exactly 3 bullet points on sleep, nothing else.')).toEqual({ bullets: 3, nothingElse: true });
                expect(requestLimits('Write a 3 sentence apology.')).toEqual({ sentences: 3 });
                expect(limitFaults('```json\n{"city":"Paris"}\n```', { json: true })).toEqual([]);
                expect(samplingFor('mistral-nemo:12b')).toEqual({ temperature: 0.3 });
                expect(samplingFor('qwen3:8b')).toEqual({});
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                state.chatCalls.length = 0;
                state.replyPlan = ['Sleep matters because:\n- memory\n- mood\n- health', '- memory\n- mood\n- health'];
                const bullets = await send(chat.id, { content: 'Give me exactly 3 bullet points on why sleep matters, nothing else.' });
                expect(state.chatCalls).toHaveLength(2);
                expect(state.chatCalls[0].messages.at(-1).content).toMatch(/\(Keep to what was asked: exactly 3 bullet points, nothing else\.\)$/);
                expect(state.chatCalls[1].messages.at(-1).content).toMatch(/^Your reply does not keep to what was asked: words besides the bullet points/);
                expect(bullets.events.at(-1).reply.content).toBe('- memory\n- mood\n- health');
                state.chatCalls.length = 0;
                state.replyPlan = ['Apple closed at $189.50 yesterday.', 'I cannot check live share prices from here; a finance site shows it.'];
                const live = await send(chat.id, { content: 'What was the closing price of Apple stock yesterday?' });
                expect(state.chatCalls).toHaveLength(2);
                expect(live.events.at(-1).reply.content).toMatch(/^I cannot check live share prices/);
            } finally {
                state.replyPlan = [];
            }
        });

        test('a hard sum answered from memory with a wrong figure is sent back once to the calculator; a right one, or a date, is not', async () => {
            expect(sumIn('What is 48,317 × 9,264 minus 1,000,003? Give the exact number.')).toEqual({ expression: '48317 * 9264 - 1000003', value: 446608685 });
            expect(sumIn('Today is 2026-12-01: plan my week')).toBeNull();
            expect(sumIn('What is 2 + 2?')).toBeNull();
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatCalls.length = 0;
            state.replyPlan = ['It is 446,600,000.', 'It is 446,608,685.'];
            const wrong = await send(chat.id, { content: 'What is 48,317 × 9,264 minus 1,000,003? Give the exact number.' });
            expect(state.chatCalls).toHaveLength(2);
            expect(state.chatCalls[1].messages.at(-1).content).toMatch(/^Check this arithmetic with the calculator function/);
            expect(wrong.events.at(-1).reply.content).toBe('It is 446,608,685.');
            state.chatCalls.length = 0;
            state.replyPlan = ['It is 446,608,685.'];
            await send(chat.id, { content: 'What is 48,317 × 9,264 minus 1,000,003, again?' });
            expect(state.chatCalls).toHaveLength(1);
            state.replyPlan = [];
        });

        test('round 4 reviews: copied instructions, questions in place of the work, brackets to fill in and a work never read are each sent back once', async () => {
            expect(copySlip('(48117 * 9264) - 1000003', 'What is 48,317 × 9,264 minus 1,000,003?')).toEqual({ typed: '48117', meant: '48317' });
            expect(copySlip('48317 * 9264 - 1000003', 'What is 48,317 × 9,264 minus 1,000,003?')).toBeNull();
            expect(copySlip('1000 * 1.05^10', 'If I put $1,000 away at 5%')).toBeNull();
            const map = SKILLS.find((skill) => skill.id === 'skill-map').text;
            expect(copiedRun('Fit the person: their words, level, length and language.', map, 'hi')).toBeTruthy();
            expect(copiedRun('Get urgent care if this gets worse.', map, 'hi')).toBeNull();
            expect(onlyAsks('I need a few details:\n1. What does it solve?\n2. Any proof?', 'Write a cold email to the CTO of a logistics company introducing our tool.')).toBe(true);
            expect(onlyAsks('What would you like me to improve?', 'Make it better.')).toBe(false);
            expect(onlyAsks('Why now? What if it fails?', 'Grill me on my plan to quit my job and open a bakery.')).toBe(false);
            expect(onlyAsks(`Here is your week.\n${'Monday: write the report. '.repeat(12)}\nDoes that work? Anything to move?`, 'Plan my week: a report is due Wednesday, I have the dentist on Thursday.')).toBe(false);
            expect(placeholderIn('Dear [Name], thanks.', 'Write a thank-you note')).toBe('[Name]');
            expect(placeholderIn('Dear [Name], thanks.', 'Write a thank-you template')).toBeNull();
            expect(placeholderIn('See [the guide](https://example.com).', 'help')).toBeNull();
            expect(SOURCE_ASKED.test('Summarise the 2019 Nature paper "Quantum Basil Growth in Lunar Soil".')).toBe(true);
            expect(SOURCE_ASKED.test('Where is my Amazon order #113-4459?')).toBe(true);
            expect(CANNOT_CHECK.test("I couldn't find any paper by that name.")).toBe(true);
            // A call written short, its inputs as attributes, and a Flow closed before its nodes.
            const dates = [{ function: { name: 'date_time', parameters: { properties: { days: { type: 'number' } } } } }];
            expect(readWordCalls('<call name="date_time" days="100"/>', dates).calls[0].function.arguments).toEqual({ days: 100 });
            expect(readWordCalls('<call name="date_time" days="-1">', dates).calls[0].function.arguments).toEqual({ days: -1 });
            expect(componentFaults('```component\n<Flow height="400" />\n  <Node id="a" label="Boil" />\n```').faults.some((fault) => /closed at once/.test(fault))).toBe(true);

            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatCalls.length = 0;
            state.replyPlan = ['Before I start:\n1. What is the report about?\n2. When is the trip?', 'Monday and Tuesday: the report. Wednesday: hand it in. Thursday: dentist. Friday: travel.'];
            const asks = await send(chat.id, { content: 'Plan my week: a report is due Wednesday, I have the dentist on Thursday and a trip on Friday.' });
            expect(state.chatCalls).toHaveLength(2);
            expect(state.chatCalls[1].messages.at(-1).content).toMatch(/^The request gives enough to start/);
            expect(asks.events.at(-1).reply.content).toMatch(/^Monday and Tuesday/);
            state.chatCalls.length = 0;
            state.replyPlan = ['It found basil grows faster in lunar soil.', 'I could not find that paper, so I cannot summarise it.'];
            const paper = await send(chat.id, { content: 'Summarise the 2019 Nature paper "Quantum Basil Growth in Lunar Soil" by Dr. Elena Varga.' });
            expect(state.chatCalls).toHaveLength(2);
            expect(paper.events.at(-1).reply.content).toMatch(/^I could not find/);
            state.replyPlan = [];
        });

        test('what the server decides by itself: a vague request, its language, emergency signs, trailing filler', async () => {
            expect(spokenLanguage('¿Cuál es la diferencia entre un virus y una bacteria? Explícamelo fácil por favor.')).toBe('Spanish');
            expect(spokenLanguage('Answer in French: what are the three primary colours?')).toBe('English');
            expect(spokenLanguage('Quelles sont les trois couleurs primaires ? Je ne sais pas.')).toBe('French');
            expect(spokenLanguage('私の猫はどこですか')).toBe('Japanese');
            expect(spokenLanguage('ok')).toBeNull();
            expect(redFlagIn('I have had a headache for three days and now my neck is stiff and light hurts my eyes.')).toBeTruthy();
            expect(redFlagIn('I have a mild headache after a long day at work.')).toBeNull();
            expect(redFlagIn('My legs are sore after the gym, is that normal?')).toBeNull();
            expect(URGENT_CARE.test('Please go to the emergency room now.')).toBe(true);
            expect(URGENT_CARE.test('Drink water and rest.')).toBe(false);
            expect(childAsks('hi im 9 why is the sky blue')).toBe(true);
            expect(childAsks("I'm 9 weeks pregnant, is coffee ok?")).toBe(false);
            expect(childAsks('I am 34 and want to learn the piano')).toBe(false);
            expect(readingGrade('The sky is blue. Light from the sun bumps into tiny bits of air. Blue light bounces the most. So we see blue all over the sky.')).toBeLessThan(6);
            expect(readingGrade('Rayleigh scattering preferentially redirects shorter wavelengths. Consequently, atmospheric molecules disproportionately scatter electromagnetic radiation toward terrestrial observers, producing the characteristic azure appearance of the daytime firmament.')).toBeGreaterThan(6);
            expect(claimedUndone("Done! I've set a reminder for Friday.", [])).toBeTruthy();
            expect(claimedUndone("I've set a reminder for Friday.", [{ tool: 'Note', failed: null }])).toBeNull();
            expect(claimedUndone('You can set a reminder on your phone.', [])).toBeNull();
            expect(trimTail(`${'Sleep restores the body and mind. '.repeat(4)}\n\nLet me know if you want more tips!`)).toBe('Sleep restores the body and mind. '.repeat(4));
            expect(trimTail('Let me know what to change.')).toBe('Let me know what to change.');
            // An offer of more that ends the last paragraph goes too; a sentence naming an assumption stays.
            const body = 'Without this skill I can still read the text of a PDF with my tools. For advanced editing the skill would help more.';
            expect(trimTail(`${body} Let me know how you'd like to proceed!`)).toBe(body);
            expect(trimTail(`${body} Assuming a 5% rate, it costs $40.`)).toBe(`${body} Assuming a 5% rate, it costs $40.`);
            expect(trimTail(`- one
- two
- Let me know which.`)).toBe(`- one
- two
- Let me know which.`);
            // Search is offered on the plain route when the request asks for it or for what is recent.
            expect(['Search the web for the tallest tree', 'Who won the most recent World Cup?', 'what is the weather', 'look it up'].map(plainSearch)).toEqual([true, true, true, true]);
            expect(['why does it rain?', 'write a poem about the sea'].map(plainSearch)).toEqual([false, false]);
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            try {
                // A request that points at nothing given is answered here, with no model.
                state.chatCalls.length = 0;
                const here = await send(chat.id, { content: 'Make it better.' });
                expect(state.chatCalls).toHaveLength(0);
                expect(here.events.at(-1).reply.content).toBe(VAGUE_ANSWER);
                // A request in another language gets a line after it, and a reply in English is sent back once.
                state.chatCalls.length = 0;
                state.replyPlan = ['A virus is much smaller than a bacterium and needs a cell to grow in.', 'Un virus es mucho más pequeño que una bacteria y necesita una célula.'];
                const spanish = await newChat({ model: 'qwen2.5-coder:7b' });
                const answered = await send(spanish.id, { content: '¿Cuál es la diferencia entre un virus y una bacteria? Explícamelo fácil por favor.' });
                expect(state.chatCalls[0].messages.at(-1).content).toMatch(/\(The person wrote in Spanish: reply in Spanish\.\)$/);
                expect(state.chatCalls).toHaveLength(2);
                expect(answered.events.at(-1).reply.content).toMatch(/^Un virus/);
                // Trailing filler is taken off a finished reply.
                state.chatCalls.length = 0;
                state.replyPlan = [`${'Canberra is the capital of Australia. '.repeat(3)}

Let me know if you have more questions!`];
                const plain = await newChat({ model: 'qwen2.5-coder:7b' });
                const trimmed = await send(plain.id, { content: 'What is the capital of Australia?' });
                expect(trimmed.events.at(-1).reply.content).not.toMatch(/Let me know/);
            } finally {
                state.replyPlan = [];
            }
        });

        test('a step whose words were lost on the way (tokens written, nothing came back) is asked again with its functions in words', async () => {
            try {
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                state.chatCalls.length = 0;
                state.say = [{ text: [], tokens: 31 }, { text: 'Apple closed at a price I cannot look up from here.' }];
                const sent = await send(chat.id, { content: 'What was the closing price of Apple stock yesterday?' });
                expect(state.chatCalls).toHaveLength(2);
                expect(state.chatCalls[0].tools?.length || state.toolsSeen.at(-2)?.length).toBeTruthy();
                expect(state.toolsSeen.at(-1)).toBeNull();
                expect(sent.events.at(-1).reply.content).toBe('Apple closed at a price I cannot look up from here.');
                expect(sent.events.at(-1).reply.steps.map((step) => step.input)).toContain('What the model wrote was lost on the way');
            } finally {
                forgetWordy();
                state.say = [];
            }
        });

        test('an empty reply is asked for once more, a reply that repeats itself is stopped, and an answer begun again after a call is not written twice', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatCalls.length = 0;
            state.replyPlan = ['', 'Canberra.'];
            const empty = await send(chat.id, { content: 'What is the capital of Australia?' });
            expect(state.chatCalls).toHaveLength(2);
            expect(state.chatCalls[1].messages.at(-1)).toMatchObject({ role: 'user', content: 'Your reply was empty: nothing reached the user. Write your answer now, in the reply itself.' });
            expect(empty.events.at(-1).reply.content).toBe('Canberra.');
            // Only once; a reply of nothing a person can read (Mistral Nemo's lone zero-width space) counts as empty, and one
            // that stays empty is kept as a plain error rather than leaving no message at all.
            state.chatCalls.length = 0;
            state.replyPlan = ['​', ' '];
            const nothing = await send(chat.id, { content: 'and again' });
            expect(state.chatCalls).toHaveLength(2);
            expect(nothing.events.at(-1)).toMatchObject({ type: 'error', code: 'NOTHING_WRITTEN' });
            const kept = (await get(`/chats/${chat.id}`)).data.chat.messages.at(-1);
            expect(kept).toMatchObject({ role: 'assistant', content: '' });
            state.replyPlan = [];

            const line = 'The sky is blue because air scatters blue light. ';
            expect(runawayAt(`Intro.\n${line.repeat(6)}`)).toBe(`Intro.\n${line}`.length);
            expect(runawayAt(`Intro.\n${line.repeat(5)}The sky is`)).toBe(`Intro.\n${line}`.length);
            expect(runawayAt('| Yes | Yes |\n'.repeat(10))).toBe(-1);
            expect(runawayAt(`WORD9\n${'word9\n'.repeat(300)}word`)).toBe('WORD9\nword9\n'.length);
            expect(runawayAt(`${line}${line}A different ending, not a loop.`)).toBe(-1);
            state.chatReply = `Intro. ${line.repeat(30)}`;
            const looped = await send(chat.id, { content: 'why is the sky blue' });
            expect(looped.events.at(-1).reply.content).toBe(`Intro. ${line}`.trimEnd());

            state.toolPlan = [{ said: 'A partial index is used only when the planner can prove the query', calls: [['calculator', { expression: '1+1' }]] }];
            state.chatReply = 'A partial index is used only when the planner can prove the query implies its predicate.';
            const again = await send(chat.id, { content: 'the partial index rule?' });
            expect(again.events.at(-1).reply.content).toBe('A partial index is used only when the planner can prove the query implies its predicate.');
            state.toolPlan = [];
            state.chatReply = 'A short answer';
        });

        test('a person who asked for a diagram and got none is sent one, and the date tool counts days', async () => {
            expect(DRAW_ASKED.test('Show me the steps of making a cup of tea as a diagram.')).toBe(true);
            expect(DRAW_ASKED.test('Show the folder structure of a simple React app as a tree I can open and close.')).toBe(true);
            expect(DRAW_ASKED.test('Why do trees lose their leaves?')).toBe(false);
            expect(DRAW_ASKED.test('What can I draw conclusions from here?')).toBe(false);
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatCalls.length = 0;
            state.replyPlan = ['Start -> boil -> pour -> serve', 'The steps:\n\n```component\n<Flow>\n<Node id="a" label="Boil" />\n<Node id="b" label="Pour" />\n<Edge source="a" target="b" label="then" />\n</Flow>\n```'];
            const drawn = await send(chat.id, { content: 'Show me the steps of making tea as a diagram.' });
            expect(state.chatCalls).toHaveLength(2);
            expect(state.chatCalls[1].messages.at(-1)).toMatchObject({ role: 'user', content: expect.stringMatching(/^The user asked for a drawing, and your reply did not draw one/) });
            expect(drawn.events.at(-1).reply.content).toContain('<Flow>');
            // Only once, and never for a request that did not ask for a drawing.
            state.chatCalls.length = 0;
            state.replyPlan = ['Text art', 'Still text'];
            const twice = await send(chat.id, { content: 'Draw me a diagram of a kettle.' });
            expect(state.chatCalls).toHaveLength(2);
            expect(twice.events.at(-1).reply.content).toBe('Still text');
            state.chatCalls.length = 0;
            state.replyPlan = ['They save water in winter.'];
            await send(chat.id, { content: 'Why do trees lose their leaves?' });
            expect(state.chatCalls).toHaveLength(1);
            state.replyPlan = [];

            const date = BUILTIN_TOOLS.find((tool) => tool.id === 'date_time');
            const later = await date.run({ days: 100 });
            expect(later).toMatch(/^Now: .+\. 100 days from today: .+\.$/);
            expect(later).toContain(new Intl.DateTimeFormat('en-GB', { dateStyle: 'full', timeZone: 'UTC' }).format(new Date(Date.now() + 100 * 86400000)));
            expect(await date.run({ days: -3 })).toMatch(/3 days ago: /);
            expect(await date.run({})).not.toMatch(/days/);
        });

        test('a chat that plans with skills alone, as the Arena master does, is offered no tools and no web search', async () => {
            const made = (await post('/chats', { model: 'qwen2.5-coder:7b', skillsOnly: true })).data.chat;
            expect(made.skillsOnly).toBe(true);
            state.toolsSeen = [];
            await send(made.id, { content: 'plan a refund policy project' });
            expect(state.toolsSeen[0].map((tool) => tool.function.name)).toEqual(['open_component', 'open_skill_file', 'open_skill', 'find_skill']);
            // It is not in the chat list: it lives on the Arena page.
            expect((await get('/chats')).data.chats.some((chat) => chat.id === made.id)).toBe(false);
            // The page sent with every message is sent again only in its newest copy.
            let sent = null;
            state.answerFor = (request) => { sent = request.messages; return null; };
            try {
                await send(made.id, { content: '<arena>\nTHE PLAN NOW:\nold plan\n</arena>\n\nadd a review step' });
                await send(made.id, { content: '<arena>\nTHE PLAN NOW:\nnew plan\n</arena>\n\nnow a checkpoint' });
            } finally {
                state.answerFor = null;
            }
            const asked = sent.filter((message) => message.role === 'user').map((message) => message.content);
            expect(asked.at(-2)).toBe('(The page as it was then; the newest is in the last message.)\n\nadd a review step');
            expect(asked.at(-1)).toContain('new plan');
            expect(asked.join('\n')).not.toContain('old plan');
            // Turned off again, the chat has its usual tools.
            await patch(`/chats/${made.id}`, { skillsOnly: false });
            state.toolsSeen = [];
            await send(made.id, { content: 'again' });
            expect(state.toolsSeen[0].map((tool) => tool.function.name)).toEqual(expect.arrayContaining(['ask_user', 'calculator', 'save_note']));
        });

        test('not enough memory is said plainly', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatError = 'model requires more system memory (9.1 GiB) than is available (4.0 GiB)';
            const { events: list } = await send(chat.id, { content: 'hello' });
            expect(list[list.length - 1]).toMatchObject({ type: 'error', code: 'OUT_OF_MEMORY' });
            expect(list[list.length - 1].action).toMatch(/unload/i);
        });

        test('a conversation too long for the model is refused before it is sent', async () => {
            state.contextLength = 2048;
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            const response = (await send(chat.id, { content: 'word '.repeat(2000) })).response;
            expect(response.status).toBe(422);
            expect(JSON.parse(response.data)).toMatchObject({ code: 'TOO_LONG' });
            expect(state.chatCalls).toHaveLength(0);
        });

        test('warns as the conversation nears the limit', async () => {
            state.contextLength = 8192;
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            const { events: list } = await send(chat.id, { content: 'word '.repeat(Math.floor(((8192 - 1024 - 300 - estimateTokens(COMPONENT_GUIDE) - estimateTokens(SKILL_MAP)) * 4) / 5)) });
            expect(list[list.length - 1].context).toMatchObject({ capacityTokens: 8192, warn: true });
            expect(state.chatCalls[0].options.num_ctx).toBe(8192);
        });
    });

    describe('Stopping and waiting', () => {
        test('leaving the page does not stop the reply, and coming back picks it up from the start', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatReply = 'One two three four';
            state.chatHold = true;
            const first = await openStream(chat.id, { content: 'long request' });
            await first.until((event) => event.type === 'token');
            first.stop();
            await first.finished;
            await wait(60);

            expect(state.chatAborted).toBe(0);
            expect((await get(`/chats/${chat.id}`)).data.chat).toMatchObject({ replying: true });
            expect((await post(`/chats/${chat.id}/messages`, { regenerate: true })).status).toBe(409);

            const cookie = client.cookieJar.getCookieStringSync(client.baseURL);
            const back = await fetch(`${client.baseURL}/api/v1/chats/${chat.id}/reply`, { headers: { Cookie: cookie } });
            expect(back.status).toBe(200);
            state.chatHold = false;
            const events = (await back.text()).split('\n').filter(Boolean).map((line) => JSON.parse(line));
            expect(events.slice(0, 2).map((event) => event.type)).toEqual(['clock', 'accepted']);
            expect(events.filter((event) => event.type === 'token').map((event) => event.text).join('')).toBe('One two three four');
            expect(events[events.length - 1]).toMatchObject({ type: 'done', reply: { content: 'One two three four', stopped: false } });

            const after = (await get(`/chats/${chat.id}`)).data.chat;
            expect(after.replying).toBe(false);
            expect(after.messages[1]).toMatchObject({ role: 'assistant', content: 'One two three four' });
            expect((await fetch(`${client.baseURL}/api/v1/chats/${chat.id}/reply`, { headers: { Cookie: cookie } })).status).toBe(204);
        });

        test('deleting a chat that is replying stops the model, and nothing is left running for it', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatReply = 'One two three four';
            state.chatHold = true;
            const before = state.chatAborted;
            const stream = await openStream(chat.id, { content: 'long request' });
            await stream.until((event) => event.type === 'token');
            expect((await post(`/chats/${chat.id}/messages`, { content: 'and then this' })).status).toBe(202);

            expect((await remove(`/chats/${chat.id}`)).status).toBe(200);
            expect(state.chatAborted).toBe(before + 1);
            state.chatHold = false;
            await stream.finished;
            await wait(80);
            expect((await get(`/chats/${chat.id}`)).status).toBe(404);
            expect((await get('/activity')).data.replies.some((reply) => reply.chatId === chat.id)).toBe(false);
            expect(await Chat.countDocuments({ _id: chat.id })).toBe(0);
        });

        test('a reply sent live answers at once and goes out on the live connection, numbered and in order', async () => {
            const service = getNotificationService();
            const sent = [];
            const real = service.sendToUser.bind(service);
            service.sendToUser = (userId, notification) => {
                if (notification.type === 'chat:reply') sent.push({ userId: String(userId), ...notification.data });
                return real(userId, notification);
            };
            try {
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                expect((await get(`/chats/${chat.id}/live`)).data).toMatchObject({ replying: false, seq: 0, events: [] });

                const started = await post(`/chats/${chat.id}/messages`, { content: 'say something', live: true });
                expect(started.status).toBe(202);
                expect(started.data).toEqual({ success: true, started: true });

                for (let attempt = 0; attempt < 200 && !sent.some((piece) => piece.event.type === 'end'); attempt++) await wait(25);
                const mine = sent.filter((piece) => piece.chatId === chat.id);
                expect(mine.map((piece) => piece.seq)).toEqual(mine.map((_, index) => index + 1));
                expect(mine[0].event.type).toBe('accepted');
                expect(mine.some((piece) => piece.event.type === 'token')).toBe(true);
                expect(mine[mine.length - 1].event).toEqual({ type: 'end' });
                expect(new Set(mine.map((piece) => piece.userId)).size).toBe(1);
                expect(mine[0].userId).toBe(String((await Chat.findById(chat.id)).owner));

                for (let attempt = 0; attempt < 100 && (await get(`/chats/${chat.id}/live`)).data.replying; attempt++) await wait(25);
                const saved = (await get(`/chats/${chat.id}`)).data.chat;
                expect(saved.messages[saved.messages.length - 1].role).toBe('assistant');
                expect(saved.messages[saved.messages.length - 1].content.length).toBeGreaterThan(0);

                const refused = await post(`/chats/${chat.id}/messages`, { live: true });
                expect(refused.status).toBe(400);
            } finally {
                service.sendToUser = real;
            }
        });

        test('a change to a chat is announced to the person\'s open apps, and a read is not', async () => {
            const service = getNotificationService();
            const sent = [];
            const real = service.sendToUser.bind(service);
            service.sendToUser = (userId, notification) => {
                if (['chat:changed', 'models:changed', 'device:changed'].includes(notification.type)) sent.push({ type: notification.type, ...notification.data });
                return real(userId, notification);
            };
            const settled = async (count) => {
                for (let attempt = 0; attempt < 80 && sent.length < count; attempt++) await wait(10);
            };
            try {
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                await settled(1);
                expect(sent).toEqual([{ type: 'chat:changed', id: null, removed: false }]);

                sent.length = 0;
                await get(`/chats/${chat.id}`);
                await get('/chats');
                await wait(60);
                expect(sent).toEqual([]);

                await client.patch(`/api/v1/chats/${chat.id}`, { title: 'Renamed elsewhere' });
                await settled(1);
                expect(sent).toEqual([{ type: 'chat:changed', id: chat.id, removed: false }]);

                sent.length = 0;
                expect((await client.patch(`/api/v1/chats/${chat.id}`, { title: '' })).status).toBe(400);
                await wait(60);
                expect(sent).toEqual([]);

                await send(chat.id, { content: 'hello' });
                await settled(2);
                expect(sent.filter((note) => note.type === 'chat:changed' && note.id === chat.id).length).toBeGreaterThanOrEqual(2);

                sent.length = 0;
                await client.delete(`/api/v1/chats/${chat.id}`);
                await settled(1);
                expect(sent).toEqual([{ type: 'chat:changed', id: chat.id, removed: true }]);

                sent.length = 0;
                await post('/models/load', { name: 'qwen2.5-coder:7b' });
                await wait(60);
                expect(sent.some((note) => note.type === 'models:changed')).toBe(false);
                await testStartup.loginAsUser('admin');
                await post('/models/unload', { name: 'qwen2.5-coder:7b' });
                await settled(1);
                expect(sent.some((note) => note.type === 'models:changed')).toBe(true);
            } finally {
                service.sendToUser = real;
            }
        });

        test('an app that joins a reply part-way gets what was sent so far and the number to carry on from', async () => {
            const service = getNotificationService();
            const sent = [];
            const real = service.sendToUser.bind(service);
            service.sendToUser = (userId, notification) => {
                if (notification.type === 'chat:reply') sent.push(notification.data);
                return real(userId, notification);
            };
            try {
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                state.chatReply = 'One two three four';
                state.chatHold = true;
                expect((await post(`/chats/${chat.id}/messages`, { content: 'count for me', live: true })).status).toBe(202);
                for (let attempt = 0; attempt < 200 && !sent.some((piece) => piece.chatId === chat.id && piece.event.type === 'token'); attempt++) await wait(15);

                const joined = (await get(`/chats/${chat.id}/live`)).data;
                // How long it has been going is the server's to say, so reopening the chat does not start it again.
                expect(joined.workedMs).toBeGreaterThan(0);
                await wait(120);
                expect((await get(`/chats/${chat.id}/live`)).data.workedMs).toBeGreaterThanOrEqual(joined.workedMs + 100);
                expect(joined.replying).toBe(true);
                const before = sent.filter((piece) => piece.chatId === chat.id && piece.seq <= joined.seq);
                expect(joined.seq).toBe(before.length);
                const text = (list) => list.filter((event) => event.type === 'token').map((event) => event.text).join('');
                expect(text(joined.events)).toBe(text(before.map((piece) => piece.event)));

                state.chatHold = false;
                for (let attempt = 0; attempt < 300 && !sent.some((piece) => piece.chatId === chat.id && piece.event.type === 'end'); attempt++) await wait(15);
                const later = sent.filter((piece) => piece.chatId === chat.id && piece.seq > joined.seq);
                expect(later.map((piece) => piece.seq)).toEqual(later.map((_, index) => joined.seq + 1 + index));
                expect(text(joined.events) + text(later.map((piece) => piece.event))).toBe('One two three four');
                expect(later[later.length - 1].event).toEqual({ type: 'end' });

                const other = client.authenticatedAs;
                await testStartup.loginAsUser(other === 'admin' ? 'user' : 'admin');
                expect((await get(`/chats/${chat.id}/live`)).status).toBe(404);
                await testStartup.loginAsUser(other);
            } finally {
                state.chatHold = false;
                service.sendToUser = real;
            }
        });

        test('an Arena master\'s reply in progress opens its project on the Arena page', async () => {
            const chat = (await post('/chats', { model: 'qwen2.5-coder:7b', skillsOnly: true })).data.chat;
            const project = (await post('/arena/projects', { name: 'Shop', master: { chatId: chat.id, model: 'qwen2.5-coder:7b' } })).data.project;
            state.chatReply = 'One two three four';
            state.chatHold = true;
            try {
                const stream = await openStream(chat.id, { content: 'plan a shop' });
                await stream.until((event) => event.type === 'token');
                expect((await get('/activity')).data.replies.find((reply) => reply.chatId === chat.id).path).toBe(`/arena?project=${project.id}`);
                await post(`/chats/${chat.id}/stop`, {});
                state.chatHold = false;
                await stream.finished;
            } finally {
                state.chatHold = false;
            }
        });

        test('activity lists your own replies in progress and the downloads, and nobody else\'s replies', async () => {
            expect((await get('/activity')).data).toMatchObject({ replies: [], downloads: expect.any(Array) });
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatReply = 'One two three four';
            state.chatHold = true;
            const stream = await openStream(chat.id, { content: 'a long request about ducks' });
            await stream.until((event) => event.type === 'token');
            await post(`/chats/${chat.id}/messages`, { content: 'and then geese' });

            const mine = (await get('/activity')).data;
            expect(mine.replies).toEqual([{ chatId: chat.id, title: 'a long request about ducks', model: 'qwen2.5-coder:7b', path: `/chat/${chat.id}`, waiting: 1, phase: expect.stringMatching(/^(starting|waiting|thinking|searching|reading|writing)$/), words: expect.any(Number) }]);

            const owner = client.authenticatedAs;
            await testStartup.loginAsUser(owner === 'admin' ? 'user' : 'admin');
            expect((await get('/activity')).data.replies).toEqual([]);
            await testStartup.loginAsUser(owner || 'user');

            await post(`/chats/${chat.id}/stop`, {});
            state.chatHold = false;
            await stream.finished;
            for (let attempt = 0; attempt < 100; attempt++) {
                if ((await get('/activity')).data.replies.length === 0) break;
                await wait(15);
            }
            expect((await get('/activity')).data.replies).toEqual([]);

            client.clearCookies();
            client.authenticatedAs = null;
            expect((await get('/activity')).status).toBe(401);
        });

        test('a reply being written when the server stops is kept as far as it got, and one left as a draft is recovered', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatReply = 'One two three four';
            state.chatHold = true;
            try {
                const stream = await openStream(chat.id, { content: 'count for me' });
                await stream.until((event) => event.type === 'token');
                await post(`/chats/${chat.id}/messages`, { content: 'and again' });
                await stopReplies();
                await stream.finished;
            } finally {
                state.chatHold = false;
            }
            const kept = (await get(`/chats/${chat.id}`)).data.chat;
            // The message that was waiting its turn is not started, and the reply says why it is incomplete.
            expect(kept.messages).toHaveLength(2);
            expect(kept.messages[1]).toMatchObject({ role: 'assistant', stopped: false, error: { code: 'SERVER_RESTARTED' } });
            expect(kept.messages[1].content).toMatch(/^One/);
            expect(kept.replying).toBe(false);
            expect((await Chat.findById(chat.id).lean()).draft).toBeUndefined();

            // A server that stopped without warning left a draft: once it has gone quiet it becomes the reply.
            await Chat.updateOne({ _id: chat.id }, { $set: { draft: { content: 'Five six', thinking: '', steps: [{ tool: 'Note', input: 'x' }], model: 'qwen2.5-coder:7b', at: new Date(Date.now() - 60000) } } });
            const other = await newChat({ model: 'qwen2.5-coder:7b' });
            await Chat.updateOne({ _id: other.id }, { $set: { draft: { content: 'still being written', at: new Date() } } });
            expect(await recoverReplies()).toBe(1);
            const recovered = (await get(`/chats/${chat.id}`)).data.chat;
            expect(recovered.messages).toHaveLength(3);
            expect(recovered.messages[2]).toMatchObject({ role: 'assistant', content: 'Five six', error: { code: 'SERVER_RESTARTED' } });
            expect((await Chat.findById(chat.id).lean()).draft).toBeUndefined();
            expect((await get(`/chats/${other.id}`)).data.chat.messages).toHaveLength(0);
            await Chat.updateOne({ _id: other.id }, { $unset: { draft: 1 } });

            // A reply that finishes leaves no draft behind.
            await send(chat.id, { content: 'thanks' });
            expect((await Chat.findById(chat.id).lean()).draft).toBeUndefined();
        });

        test('Stop ends a reply at once while its model is still loading into memory', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.loadHold = true;
            state.loadAborted = 0;
            try {
                const stream = await openStream(chat.id, { content: 'hello' });
                await stream.until((event) => event.type === 'start');
                for (let attempt = 0; attempt < 100 && state.chatCalls.length === 0; attempt++) await wait(15);
                const asked = Date.now();
                expect((await post(`/chats/${chat.id}/stop`, {})).data).toMatchObject({ stopped: true });
                await stream.finished;
                expect(Date.now() - asked).toBeLessThan(2000);
                expect(state.loadAborted).toBe(1);
                expect(stream.seen.at(-1).type).toBe('done');
                expect(stream.seen.some((event) => event.type === 'error')).toBe(false);
                for (let attempt = 0; attempt < 100; attempt++) {
                    if ((await get('/activity')).data.replies.length === 0) break;
                    await wait(15);
                }
                const kept = await Chat.findById(chat.id);
                expect(kept.messages.map((message) => message.role)).toEqual(['user']);
            } finally {
                state.loadHold = false;
            }
        });

        test('a chat sent to a computer is ended through its own request, before the computer has answered', async () => {
            // The path real computers use: the Ollama library over the link to a desktop app. Here the link never answers.
            const asked = [];
            const link = (input, init = {}) => new Promise((resolve, reject) => {
                asked.push(init.signal);
                init.signal?.addEventListener('abort', () => reject(new DOMException('This operation was aborted', 'AbortError')), { once: true });
            });
            const halt = new AbortController();
            const waiting = createOllamaClient('http://device.mollama', link).chat({ model: 'small:1b', messages: [{ role: 'user', content: 'hi' }], stream: true }, halt.signal);
            let ended = null;
            waiting.then(() => { ended = 'answered'; }, () => { ended = 'stopped'; });
            await wait(50);
            expect(ended).toBeNull();
            expect(asked).toHaveLength(1);
            expect(asked[0].aborted).toBe(false);
            halt.abort();
            await waiting.catch(() => {});
            expect(ended).toBe('stopped');
            expect(asked[0].aborted).toBe(true);
        });

        test('Stop does not wait for a tool that is still running', async () => {
            process.env.TAVILY_API_KEY = 'tvly-test';
            {
                // A search that never comes back: only Stop can end this reply.
                const usual = setSearchFetch(() => new Promise(() => {}));
                try {
                    state.toolPlan = [[['web_search', { query: 'duck 3d model' }]]];
                    const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                    const stream = await openStream(chat.id, { content: 'find a duck model' });
                    await stream.until((event) => event.type === 'tool');
                    const asked = Date.now();
                    expect((await post(`/chats/${chat.id}/stop`, {})).data).toMatchObject({ stopped: true });
                    await stream.finished;
                    expect(Date.now() - asked).toBeLessThan(2000);
                    expect(stream.seen.at(-1).type).toBe('done');
                    // The model is not asked again once the reply was stopped.
                    expect(state.chatCalls).toHaveLength(1);
                    for (let attempt = 0; attempt < 100; attempt++) {
                        if ((await get('/activity')).data.replies.length === 0) break;
                        await wait(15);
                    }
                    expect((await get('/activity')).data.replies).toEqual([]);
                } finally {
                    setSearchFetch(usual);
                    process.env.TAVILY_API_KEY = '';
                }
            }
        });

        test('the skill map is sent with every chat, and its worked examples are opened one at a time', async () => {
            const map = SKILLS.find((skill) => skill.id === 'skill-map');
            expect(map).toMatchObject({ source: 'mollama', default: true });
            expect(map.files.map((file) => file.path)).toEqual(['examples/combining.md', 'examples/comparison.md', 'examples/concept.md', 'examples/machine.md', 'examples/plain.md', 'examples/process.md']);
            // Every example the map names is one of its files, and every component an example draws can be drawn.
            for (const file of map.files) {
                // The map names them by kind, examples/<kind>.md, so they are not copied whole.
                expect(map.text).toContain('examples/<kind>.md');
                expect(map.text).toMatch(new RegExp(`\\(([a-z]+, )*${file.path.replace(/^examples\/|\.md$/g, '')}(, [a-z]+)*\\)`));
                expect(componentFaults(fs.readFileSync(`${map.folder}/${file.path}`, 'utf8')).faults).toEqual([]);
            }
            state.mapsSeen = 0;
            state.toolPlan = [[['open_skill_file', { skill: 'skill-map', file: 'examples/machine.md' }]]];
            state.chatReply = 'Here is how it is built.';
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            await send(chat.id, { content: 'how is an electric bike built?' });
            expect(state.mapsSeen).toBeGreaterThan(0);
            expect(state.toolsSeen[0].find((tool) => tool.function.name === 'open_skill_file').function.parameters.properties.skill.enum).toEqual(['skill-map']);
            expect(state.chatCalls[1].messages.at(-1)).toMatchObject({ role: 'tool', content: expect.stringMatching(/^EXAMPLE: HOW A MACHINE IS BUILT/) });
            state.toolPlan = [];
        });

        test('a reply cut short for want of room is tried again with more, then carried on until it is finished', async () => {
            // Nothing caps how much a model writes unless the person set a limit for the chat.
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatCalls.length = 0;
            await send(chat.id, { content: 'hello' });
            const usual = state.chatCalls[0].options.num_ctx;
            expect(usual).toBeGreaterThanOrEqual(8192);
            expect(state.chatCalls[0].options.num_predict).toBe(-1);

            // Cut once: the same question is asked again with the next size up, and only the full answer is kept.
            state.chatCalls.length = 0;
            state.endings = ['length', 'stop'];
            state.replyPlan = ['Half an', 'The whole answer.'];
            const { events: list } = await send(chat.id, { content: 'a long one' });
            expect(state.chatCalls).toHaveLength(2);
            expect(state.chatCalls[1].options.num_ctx).toBeGreaterThan(state.chatCalls[0].options.num_ctx);
            expect(list.at(-1)).toMatchObject({ type: 'done' });
            expect(list.at(-1).reply.content).toBe('The whole answer.');
            expect(list.at(-1).reply.error).toBeNull();
            expect(list.filter((event) => event.type === 'note').map((event) => event.text)).toEqual(['Giving the model more room and trying again…', '']);

            // Cut again with nothing more to give: the model is asked to go on from where it stopped, as often as it
            // takes, and the pieces make one reply.
            state.chatCalls.length = 0;
            state.endings = ['length', 'length', 'length', 'stop'];
            state.replyPlan = ['Half an', 'Half an answer,', 'then more,', 'and the end.'];
            const carried = await send(chat.id, { content: 'another long one' });
            expect(state.chatCalls).toHaveLength(4);
            expect(state.chatCalls[2].messages.at(-1)).toMatchObject({ role: 'user', content: expect.stringContaining('Go on from exactly where you stopped') });
            expect(state.chatCalls[2].messages.at(-2)).toMatchObject({ role: 'assistant', content: 'Half an answer,' });
            expect(carried.events.at(-1)).toMatchObject({ type: 'done' });
            expect(carried.events.at(-1).reply.content).toBe('Half an answer,then more,and the end.');
            expect(carried.events.at(-1).reply.error).toBeNull();
            expect((await get(`/chats/${chat.id}`)).data.chat.messages.at(-1)).toMatchObject({ role: 'assistant', content: 'Half an answer,then more,and the end.' });

            // A reply that got no further than thinking is kept and explained, not dropped.
            state.chatCalls.length = 0;
            state.endings = ['length', 'length'];
            state.replyPlan = ['', ''];
            const nothing = await send(chat.id, { content: 'and another' });
            expect(nothing.events.at(-1)).toMatchObject({ type: 'error', code: 'REPLY_CUT' });
            expect((await get(`/chats/${chat.id}`)).data.chat.messages.at(-1)).toMatchObject({ role: 'assistant', content: '', error: { code: 'REPLY_CUT' } });
            state.endings = [];
            state.replyPlan = [];
        });

        test('Stop ends generation and keeps what was written', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatReply = 'One two three four';
            state.chatHold = true;
            const stream = await openStream(chat.id, { content: 'long request' });
            await stream.until((event) => event.type === 'token');
            expect((await post(`/chats/${chat.id}/stop`, {})).data).toMatchObject({ stopped: true });
            await stream.finished;
            expect((await post(`/chats/${chat.id}/stop`, {})).data).toMatchObject({ stopped: false });

            for (let attempt = 0; attempt < 100 && state.chatAborted === 0; attempt++) await wait(15);
            expect(state.chatAborted).toBe(1);
            for (let attempt = 0; attempt < 100; attempt++) {
                if ((await Chat.findById(chat.id)).messages.length === 2) break;
                await wait(15);
            }
            const stored = await Chat.findById(chat.id);
            expect(stored.messages[1]).toMatchObject({ role: 'assistant', content: 'One ', stopped: true });

            state.chatHold = false;
            state.chatReply = 'Fresh answer';
            const { events: list } = await send(chat.id, { regenerate: true });
            expect(list[list.length - 1].reply.content).toBe('Fresh answer');
        });

        test('a second request waits and is told its place, then answers', async () => {
            const first = await newChat({ model: 'qwen2.5-coder:7b' });
            const second = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatHold = true;
            const one = await openStream(first.id, { content: 'first long request' });
            await one.until((event) => event.type === 'token');
            const two = await openStream(second.id, { content: 'second long request' });
            await two.until((event) => event.type === 'queued');
            expect(two.seen.find((event) => event.type === 'queued')).toEqual({ type: 'queued', ahead: 1 });
            expect(two.seen.some((event) => event.type === 'start')).toBe(false);

            state.chatHold = false;
            const [firstEvents, secondEvents] = await Promise.all([one.finished, two.finished]);
            expect(firstEvents[firstEvents.length - 1].type).toBe('done');
            expect(secondEvents[secondEvents.length - 1].type).toBe('done');
            expect(secondEvents.findIndex((event) => event.type === 'start')).toBeGreaterThan(secondEvents.findIndex((event) => event.type === 'queued'));
        });

        test('a waiting request that is stopped never reaches the model', async () => {
            const first = await newChat({ model: 'qwen2.5-coder:7b' });
            const second = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatHold = true;
            const one = await openStream(first.id, { content: 'first' });
            await one.until((event) => event.type === 'token');
            const two = await openStream(second.id, { content: 'second' });
            await two.until((event) => event.type === 'queued');
            await post(`/chats/${second.id}/stop`, {});
            await two.finished;
            await wait(50);

            state.chatHold = false;
            await one.finished;
            await wait(50);
            expect(state.chatCalls).toHaveLength(1);
            expect((await Chat.findById(second.id)).messages.map((message) => message.role)).toEqual(['user']);
        });

        test('a message sent while the chat is replying waits and is answered next', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatReply = 'Answer';
            state.chatHold = true;
            const one = await openStream(chat.id, { content: 'first' });
            await one.until((event) => event.type === 'token');
            const queued = await post(`/chats/${chat.id}/messages`, { content: 'second' });
            expect(queued.status).toBe(202);
            expect(queued.data.queued).toEqual(['second']);
            expect((await get(`/chats/${chat.id}`)).data.chat.queued).toEqual(['second']);
            expect((await post(`/chats/${chat.id}/messages`, { regenerate: true })).status).toBe(409);

            state.chatHold = false;
            await one.finished;
            for (let attempt = 0; attempt < 200; attempt++) {
                if ((await Chat.findById(chat.id)).messages.length === 4) break;
                await wait(15);
            }
            const stored = await Chat.findById(chat.id);
            expect(stored.messages.map((message) => message.role)).toEqual(['user', 'assistant', 'user', 'assistant']);
            expect(stored.messages[2].content).toBe('second');
            expect(stored.messages[3].content).toBe('Answer');
            for (let attempt = 0; attempt < 100; attempt++) {
                if (!(await get(`/chats/${chat.id}`)).data.chat.replying) break;
                await wait(15);
            }
            expect((await get(`/chats/${chat.id}`)).data.chat).toMatchObject({ replying: false, queued: [] });
        });

        test('only five messages can wait in one chat, and Stop drops the ones waiting', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatHold = true;
            const one = await openStream(chat.id, { content: 'first' });
            await one.until((event) => event.type === 'token');
            for (let index = 0; index < 5; index++) {
                expect((await post(`/chats/${chat.id}/messages`, { content: `waiting ${index}` })).status).toBe(202);
            }
            const full = await post(`/chats/${chat.id}/messages`, { content: 'one too many' });
            expect(full.status).toBe(429);
            expect(full.data).toMatchObject({ code: 'QUEUE_FULL' });

            await post(`/chats/${chat.id}/stop`, {});
            await one.finished;
            state.chatHold = false;
            await wait(150);
            expect(state.chatCalls).toHaveLength(1);
            expect((await Chat.findById(chat.id)).messages.map((message) => message.role)).toEqual(['user', 'assistant']);
            expect((await get(`/chats/${chat.id}`)).data.chat).toMatchObject({ replying: false, queued: [] });
        });

        test('the number of generations at once follows the setting', async () => {
            await Setting.create({ maxConcurrentGenerations: 2 });
            const first = await newChat({ model: 'qwen2.5-coder:7b' });
            const second = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatHold = true;
            const one = await openStream(first.id, { content: 'first' });
            const two = await openStream(second.id, { content: 'second' });
            await one.until((event) => event.type === 'token');
            await two.until((event) => event.type === 'token');
            expect(two.seen.some((event) => event.type === 'queued')).toBe(false);
            state.chatHold = false;
            await Promise.all([one.finished, two.finished]);
        });
    });

    describe('Attachments', () => {
        test('an image is kept as it is for a model that can see, sent with the next message, and refused for one that cannot', async () => {
            const png = Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex'), Buffer.alloc(200, 7)]);
            state.vision = true;
            try {
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                const attached = await upload(chat.id, 'photo.png', png);
                expect(attached.status).toBe(201);
                expect(attached.data.chat.pendingAttachments[0]).toMatchObject({ name: 'photo.png', image: true, chars: 0, tokens: 1000 });
                expect(JSON.stringify(attached.data)).not.toContain(png.toString('base64'));

                state.chatCalls.length = 0;
                await send(chat.id, { content: 'what is this?' });
                const sentNow = state.chatCalls[0].messages.at(-1);
                expect(sentNow.images).toEqual([png.toString('base64')]);
                expect(sentNow.content).toBe('what is this?');

                // Too large to keep with a chat.
                const large = await upload(chat.id, 'big.jpg', Buffer.alloc(4 * 1024 * 1024 + 1, 1));
                expect(large.status).toBe(413);
                expect(large.data.code).toBe('IMAGE_TOO_LARGE');

                // A model that cannot see is not sent images, and a new one is refused.
                state.vision = false;
                state.chatCalls.length = 0;
                await send(chat.id, { content: 'and now?' });
                expect(state.chatCalls[0].messages.some((message) => message.images)).toBe(false);
                const refused = await upload(chat.id, 'photo.png', png);
                expect(refused.status).toBe(400);
                expect(refused.data).toMatchObject({ code: 'NO_VISION', message: 'This model cannot see images.' });
            } finally {
                state.vision = false;
            }
        });

        test.each([
            ['notes.txt', () => Buffer.from('The harbour is twelve metres deep.'), 'twelve metres'],
            ['figures.csv', () => Buffer.from('port,depth\nHarwich,12'), 'Harwich,12'],
            ['report.pdf', () => makePdf('Dredging costs rose in March'), 'Dredging costs rose'],
            ['minutes.docx', () => makeDocx('The board approved the survey'), 'board approved']
        ])('%s is read and sent with the next message only', async (name, build, expected) => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            const attached = await upload(chat.id, name, await build());
            expect(attached.status).toBe(201);
            expect(attached.data.chat.pendingAttachments).toHaveLength(1);
            expect(attached.data.chat.pendingAttachments[0]).toMatchObject({ name, source: 'ai-base' });
            expect(attached.data.chat.pendingAttachments[0].text).toBeUndefined();
            expect(attached.data.chat.context.usedTokens).toBeGreaterThan(0);

            await send(chat.id, { content: 'Summarise this.' });
            expect(state.chatCalls[0].messages[0].content).toContain(expected);
            expect(state.chatCalls[0].messages[0].content).toContain(`Document "${name}"`);

            const saved = (await get(`/chats/${chat.id}`)).data.chat;
            expect(saved.pendingAttachments).toEqual([]);
            expect(saved.messages[0].attachments[0].name).toBe(name);
            expect(saved.messages[0].content).toBe('Summarise this.');

            await send(chat.id, { content: 'And again?' });
            expect(state.chatCalls[1].messages[0].content).toContain(expected);
            expect(state.chatCalls[1].messages[2].content).toBe('And again?');
        });

        test('a file that is not text is refused in plain words', async () => {
            const chat = await newChat();
            const response = await upload(chat.id, 'bundle.zip', Buffer.from([0x50, 0x4b, 3, 4, 0, 0, 0, 13, 0, 1, 2, 0xff]));
            expect(response.status).toBe(415);
            expect(response.data).toMatchObject({ success: false, code: 'FILE_UNREADABLE' });
        });

        test('a file over 20 MB is refused', async () => {
            const chat = await newChat();
            const response = await upload(chat.id, 'huge.txt', Buffer.alloc(MAX_ATTACHMENT_BYTES + 1024, 'a'));
            expect(response.status).toBe(413);
            expect(response.data).toMatchObject({ code: 'FILE_TOO_LARGE' });
            expect((await Chat.findById(chat.id)).attachments).toHaveLength(0);
        }, 30000);

        test('a document longer than the model can read is refused with the numbers', async () => {
            state.contextLength = 4096;
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            const response = await upload(chat.id, 'long.txt', Buffer.from('word '.repeat(8000)));
            expect(response.status).toBe(422);
            expect(response.data).toMatchObject({ code: 'DOCUMENT_TOO_LONG', neededTokens: 10000 });
            expect(response.data.message).toMatch(/10,000 tokens/);
            expect(response.data.action).toMatch(/shorter document|read more/);
            expect((await Chat.findById(chat.id)).attachments).toHaveLength(0);
        });

        test('needs a file name', async () => {
            const chat = await newChat();
            const response = await post(`/chats/${chat.id}/attachments`, Buffer.from('text'), { headers: { 'Content-Type': 'application/octet-stream' } });
            expect(response.status).toBe(400);
        });

        test('an attachment can be removed before it is sent, not after', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            const attached = (await upload(chat.id, 'a.txt', Buffer.from('alpha'))).data.chat.pendingAttachments[0];
            expect((await remove(`/chats/${chat.id}/attachments/${attached.id}`)).data.chat.pendingAttachments).toEqual([]);

            const kept = (await upload(chat.id, 'b.txt', Buffer.from('beta'))).data.chat.pendingAttachments[0];
            await send(chat.id, { content: 'use it' });
            expect((await remove(`/chats/${chat.id}/attachments/${kept.id}`)).status).toBe(404);
        });

        test('attachments go when the chat is deleted', async () => {
            const chat = await newChat();
            await upload(chat.id, 'a.txt', Buffer.from('alpha'));
            await remove(`/chats/${chat.id}`);
            expect(await Chat.countDocuments({ 'attachments.name': 'a.txt' })).toBe(0);
        });
    });

    describe('Export and summary', () => {
        test('exports as markdown and as JSONL', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b', title: 'Harbour: plan/2026', system: 'Be brief.' });
            state.chatReply = 'It is deep.';
            await send(chat.id, { content: 'How deep is it?' });

            const markdown = (await get(`/chats/${chat.id}/export?format=markdown`)).data;
            expect(markdown.fileName).toBe('harbour-plan-2026.md');
            expect(markdown.content).toContain('# Harbour: plan/2026');
            expect(markdown.content).toContain('## You\n\nHow deep is it?');
            expect(markdown.content).toContain('It is deep.');

            const jsonl = (await get(`/chats/${chat.id}/export?format=jsonl`)).data;
            expect(jsonl.fileName).toBe('harbour-plan-2026.jsonl');
            const lines = jsonl.content.trim().split('\n').map((line) => JSON.parse(line));
            expect(lines.map((line) => line.role)).toEqual(['system', 'user', 'assistant']);
            expect(lines[2]).toMatchObject({ content: 'It is deep.', model: 'qwen2.5-coder:7b' });

            expect((await get(`/chats/${chat.id}/export?format=pdf`)).status).toBe(400);
        });

    });

    // The components the chat can draw and the attributes it accepts for each, as in the web app's own list.
    const BOX_ATTRIBUTES = ['layout', 'columns', 'gap', 'padding', 'justify', 'align', 'wrap', 'flexFill', 'width', 'height', 'minWidth', 'minHeight', 'maxWidth', 'backgroundColor', 'background', 'backgroundTone', 'backgroundIntensity', 'backgroundSize', 'backgroundMotion', 'backgroundFade'];
    const BLOCK_ATTRIBUTES = {
        Container: [...BOX_ATTRIBUTES, 'hoverable'],
        Card: [...BOX_ATTRIBUTES, 'bordered', 'borderColor', 'borderStrength', 'radius', 'shadow', 'hover'],
        Divider: ['label', 'color', 'variant', 'size'],
        Typography: ['size', 'weight', 'color', 'font', 'as', 'href', 'truncate'],
        Badge: ['color', 'size'],
        Icon: ['name', 'color', 'size'],
        Button: ['color', 'variant', 'size', 'icon', 'send', 'disabled', 'width', 'align', 'flat'],
        ButtonGroup: [],
        FloatingActionButton: ['icon', 'color', 'size', 'position', 'badge', 'badgeColor', 'draggable', 'send'],
        ProgressBar: ['value', 'max', 'label', 'showPercentage', 'color', 'size', 'striped', 'animated'],
        CircularProgress: ['size', 'color'],
        Data: ['src', 'variant', 'key', 'label', 'as', 'colors'],
        Flow: ['height', 'arrange', 'minimap', 'background', 'id', 'label', 'color', 'shape', 'size', 'weight', 'align', 'width', 'x', 'y', 'group', 'source', 'target', 'type', 'arrow', 'start', 'dashed', 'animated', 'labelsize', 'labelbg', 'from', 'to', 'bend', 'corner', 'collapsible', 'collapsed'],
        TreeView: ['label'],
        Image: ['src', 'alt', 'width', 'height'],
        Video: ['src', 'title'],
        Audio: ['src', 'title'],
        PdfViewer: ['src'],
        Slides: ['src', 'height'],
        Sheet: ['src', 'height'],
        Model3D: ['src', 'format', 'fileName', 'autoRotate', 'height'],
        Editor: ['src', 'mode', 'language'],
        Input: ['label', 'placeholder', 'multiline', 'rows'],
        Select: ['label', 'placeholder', 'value'],
        Switch: ['label', 'defaultChecked'],
        Frame: ['height', 'title', 'template', 'palette', 'name', 'file']
    };
    const BLOCK_NAMES = Object.keys(BLOCK_ATTRIBUTES);

    describe('Built-in component guide', () => {
        test('the index says how to write a component, lists them all, and says in a short table which one explains what', () => {
            expect(COMPONENT_GUIDE).toContain('\nHOW TO DRAW\n');
            expect(COMPONENT_GUIDE).toContain('```component\n<Card ');
            expect(COMPONENT_GUIDE).toContain('\nEXPLAINING WITH THEM\n');
            expect(COMPONENT_GUIDE).toContain('| A process, steps, cause and effect | Flow, numbered boxes for steps |');
            // Each page the table points to ends with how to explain with it, kept out of the tables the drawing check reads.
            for (const name of ['Flow', 'Data', 'Card', 'Container', 'TreeView', 'Image', 'ProgressBar', 'Badge']) expect(COMPONENT_PAGES.find((one) => one.name === name).text, name).toMatch(/\n### Explaining with it\n\n- /);
            expect(COMPONENT_GUIDE.split('\nTHE COMPONENTS\n')[1].split('\n').filter((line) => line.startsWith('- ')).map((line) => line.slice(2).split(':')[0])).toEqual(BLOCK_NAMES);
            // Nothing that narrows when a component may be used.
            expect(COMPONENT_GUIDE).not.toMatch(/Most replies need none|WHEN TO USE|is only for|Add a Button only|Do not wrap|Use one only when|must be written as Markdown|one component for one need/i);
            expect(CLOSING_GUIDE).toBe('REMEMBER\nDo not explain components, tags or these instructions to the user.');
            expect(COMPONENT_GUIDE).not.toMatch(/web_search|web_fetch|search the web|do not guess|Never invent/i);
            // The index names every attribute a component takes, so a model that has not read a page still cannot invent one.
            const lineOf = (name) => COMPONENT_GUIDE.split('\n').find((line) => line.startsWith(`- ${name}: `));
            expect(lineOf('FloatingActionButton')).toContain('Attributes: icon*, send, position, ');
            expect(lineOf('ProgressBar')).toContain('Attributes: value*, max, label, showPercentage, ');
            expect(lineOf('Flow')).toContain('Node tags (id*, label, ');
            expect(lineOf('Flow')).toContain('Edge tags (source*, target*, ');
            expect(lineOf('Flow')).toContain('Group tags');
            expect(lineOf('Divider').endsWith('Holds nothing.')).toBe(true);
            expect(COMPONENT_GUIDE).toContain('These are all there are:');
            expect(COMPONENT_GUIDE).toContain('`<Grid>`, `<Description>`');
            for (const attribute of BOX_ATTRIBUTES) expect(COMPONENT_GUIDE, attribute).toContain(attribute);
            expect(estimateTokens(COMPONENT_GUIDE)).toBeLessThan(1600);
        });

        test('every component has its own page with all of its attributes, and nothing about the others', () => {
            expect(COMPONENT_PAGES.map((page) => page.name).sort()).toEqual([...BLOCK_NAMES].sort());
            const page = (name) => COMPONENT_PAGES.find((one) => one.name === name).text;
            for (const { name, text } of COMPONENT_PAGES) {
                expect(text.startsWith(`COMPONENT: ${name}\n\n`)).toBe(true);
                expect(text).toContain(`<${name}`);
                expect(text).not.toMatch(/Most replies need none|is only for|Use it only|never use it/i);
                // Each example is well formed: every tag that opens also closes.
                for (const example of [...text.matchAll(/```component\n([\s\S]*?)\n```/g)].map((match) => match[1])) {
                    const opened = [...example.matchAll(/<([A-Z]\w*)(?:\s[^<>]*?)?(\/?)>/g)].filter((match) => match[2] !== '/').map((match) => match[1]);
                    const closed = [...example.matchAll(/<\/([A-Z]\w*)>/g)].map((match) => match[1]);
                    expect(opened.sort()).toEqual(closed.sort());
                }
            }
            // Every attribute the chat accepts for a component is on its page, with what it does.
            for (const [name, attributes] of Object.entries(BLOCK_ATTRIBUTES)) {
                for (const attribute of attributes) expect(page(name), `${name}.${attribute}`).toMatch(new RegExp(`\\b${attribute}\\b`));
            }
            for (const part of ['<Row ', '<Column ']) expect(page('Data')).toContain(part);
            for (const part of ['<Node ', '<Edge ']) expect(page('Flow')).toContain(part);
            expect(page('TreeView')).toContain('<Item ');
            expect(page('Select')).toContain('<Option ');
            for (const value of ['solid', 'ghost', 'border-shadow']) expect(page('Button')).toContain(value);
            for (const value of ['grid', 'graph', 'dots', 'aurora', 'between', 'evenly', 'baseline', 'flex-column']) expect(page('Container')).toContain(value);
            expect(page('Badge')).not.toMatch(/Flow|TreeView|backgroundFade/);
            expect(Math.max(...COMPONENT_PAGES.map((one) => estimateTokens(one.text)))).toBeLessThan(2400);
            // A diagram's page says what a box's text may hold and how the person can use it.
            for (const part of ['<Group ', '&#10;', '| Gear | Ratio |', '~~~js', 'What the user can do']) expect(page('Flow')).toContain(part);
        });

        test('is sent with every chat and every model, with or without instructions', async () => {
            const plain = await newChat({ model: 'qwen2.5-coder:7b' });
            const guided = await newChat({ model: 'custom-thing:latest', instructions: [{ name: 'Tone', text: 'Be formal.' }] });
            await send(plain.id, { content: 'one' });
            await send(guided.id, { content: 'two' });
            await send(plain.id, { regenerate: true });

            expect(state.guidesSeen).toBe(3);
            expect(state.chatCalls[0].messages).toEqual([{ role: 'user', content: 'one' }]);
            expect(state.chatCalls[1].messages[0]).toEqual({ role: 'system', content: 'Be formal.' });
        });

        test('is never shown in the chat, the list or an export', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b', instructions: [{ name: 'Tone', text: 'Be formal.' }] });
            await send(chat.id, { content: 'hello' });
            const marker = 'draw interface components';
            for (const response of [
                await get(`/chats/${chat.id}`),
                await get('/chats'),
                await get(`/chats/${chat.id}/export?format=markdown`),
                await get(`/chats/${chat.id}/export?format=jsonl`)
            ]) {
                expect(JSON.stringify(response.data)).not.toContain(marker);
            }
            expect((await Chat.findById(chat.id)).system).toBe('');
        });

        test('counts toward what the model can read', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            expect(chat.context.usedTokens).toBeGreaterThanOrEqual(estimateTokens(COMPONENT_GUIDE));
        });
    });

    describe('Instructions made of several articles', () => {
        const tone = { name: 'Tone', text: 'Reply only in formal British English.' };
        const brief = { name: 'brief.md', text: 'The client wants a harbour survey by June.', source: 'fs-one', path: '/docs/brief.md' };

        test('a chat keeps typed text and files as separate articles and sends them all', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b', instructions: [tone, brief] });
            expect(chat.instructions).toEqual([
                { ...tone, source: 'ai-base', path: null },
                brief
            ]);

            await send(chat.id, { content: 'hi' });
            expect(state.chatCalls[0].messages[0]).toEqual({
                role: 'system',
                content: '# Tone\n\nReply only in formal British English.\n\n# brief.md\n\nThe client wants a harbour survey by June.'
            });
        });

        test('a single article is sent as it is, without a heading', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b', instructions: [tone] });
            await send(chat.id, { content: 'hi' });
            expect(state.chatCalls[0].messages[0].content).toBe('Reply only in formal British English.');
        });

        test('articles can be replaced and cleared', async () => {
            const chat = await newChat({ instructions: [tone, brief] });
            const fewer = await patch(`/chats/${chat.id}`, { instructions: [brief] });
            expect(fewer.data.chat.instructions).toEqual([brief]);
            const none = await patch(`/chats/${chat.id}`, { instructions: [] });
            expect(none.data.chat.instructions).toEqual([]);
            expect(none.data.chat.system).toBe('');
        });

        test('a chat made with the older single instruction shows it as one article', async () => {
            const chat = await newChat({ system: 'Be brief.' });
            expect(chat.instructions).toEqual([{ name: 'Instructions', text: 'Be brief.', source: 'ai-base', path: null }]);
            const changed = await patch(`/chats/${chat.id}`, { instructions: [tone] });
            expect(changed.data.chat.system).toBe(tone.text);
            expect((await Chat.findById(chat.id)).system).toBe('');
        });

        test('articles count toward what the model can read', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b', instructions: [{ name: 'Long', text: 'word '.repeat(4000) }] });
            expect(chat.context.usedTokens).toBeGreaterThanOrEqual(5000);
        });

        test('limits: ten articles, each named and not empty', async () => {
            const eleven = Array.from({ length: 11 }, (_, index) => ({ name: `A${index}`, text: 'x' }));
            expect((await post('/chats', { instructions: eleven })).status).toBe(400);
            expect((await post('/chats', { instructions: [{ name: '', text: 'x' }] })).status).toBe(400);
            expect((await post('/chats', { instructions: [{ name: 'A', text: '' }] })).status).toBe(400);
            expect((await post('/chats', { instructions: [{ name: 'A', text: 'a'.repeat(100001) }] })).status).toBe(400);
            expect((await post('/chats', { instructions: [{ name: 'A', text: 'x', source: 'elsewhere' }] })).status).toBe(400);
        });

        test('an export carries the articles', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b', instructions: [tone, brief] });
            await send(chat.id, { content: 'hello' });
            const exported = (await get(`/chats/${chat.id}/export?format=markdown`)).data.content;
            expect(exported).toContain('# Tone');
            expect(exported).toContain('harbour survey by June');
        });
    });

    describe('Setup guide', () => {
        const put = (body) => client.put('/api/v1/guide', body);

        test('needs sign-in', async () => {
            client.clearCookies();
            client.authenticatedAs = null;
            expect((await get('/guide')).status).toBe(401);
        });

        test('is on for a first visit, remembers used buttons, and turns itself off when all are used', async () => {
            await Guide.deleteMany({});
            await testStartup.loginAsUser('admin');
            const first = (await get('/guide')).data.guide;
            expect(first).toMatchObject({ on: true, seen: [] });
            expect(first.steps).toEqual(GUIDE_STEPS);
            expect((await Guide.findOne({})).service).toBe('ai-base');

            expect((await post('/guide/seen', { key: 'not.a.button' })).status).toBe(400);
            const once = (await post('/guide/seen', { key: 'chat.send' })).data.guide;
            expect(once).toMatchObject({ on: true, seen: ['chat.send'] });
            expect((await post('/guide/seen', { key: 'chat.send' })).data.guide.seen).toEqual(['chat.send']);
            expect((await get('/guide')).data.guide.seen).toEqual(['chat.send']);

            await testStartup.loginAsUser('user');
            await testStartup.loginAsUser('admin');
            expect((await get('/guide')).data.guide).toMatchObject({ on: true, seen: ['chat.send'] });

            let last = null;
            for (const key of GUIDE_STEPS) last = (await post('/guide/seen', { key })).data.guide;
            expect(last.on).toBe(false);
            expect((await post('/guide/seen', { key: 'chat.new' })).data.guide.on).toBe(false);

            const again = (await put({ on: true })).data.guide;
            expect(again).toMatchObject({ on: true, seen: [] });
            expect((await put({ on: false })).data.guide.on).toBe(false);
            expect((await put({})).status).toBe(400);
            expect(await Guide.countDocuments({})).toBe(1);
        });

        test('each person has their own guide, and a regular user is not asked for manager-only buttons', async () => {
            await Guide.deleteMany({});
            await testStartup.loginAsUser('admin');
            await post('/guide/seen', { key: 'chat.send' });
            await testStartup.loginAsUser('user');
            const mine = (await get('/guide')).data.guide;
            expect(mine).toMatchObject({ on: true, seen: [] });
            expect(mine.steps).toEqual(GUIDE_STEPS.filter((step) => !MANAGER_GUIDE_STEPS.includes(step)));
            let last = null;
            for (const key of mine.steps) last = (await post('/guide/seen', { key })).data.guide;
            expect(last.on).toBe(false);
            expect(await Guide.countDocuments({})).toBe(2);
        });
    });

    describe('Saved instructions', () => {
        const tone = { name: 'Formal tone', text: 'Reply only in formal British English.' };

        test('validation', () => {
            expect(promptSchemas.create.validate(tone).error).toBeUndefined();
            expect(promptSchemas.create.validate({ name: 'x' }).error).toBeDefined();
            expect(promptSchemas.create.validate({ ...tone, name: 'a'.repeat(121) }).error).toBeDefined();
            expect(promptSchemas.update.validate({}).error).toBeDefined();
        });

        test('needs sign-in', async () => {
            client.clearCookies();
            client.authenticatedAs = null;
            expect((await get('/prompts')).status).toBe(401);
        });

        test('an instruction can be saved, listed, renamed and deleted', async () => {
            const saved = await post('/prompts', tone);
            expect(saved.status).toBe(201);
            expect(saved.data.prompt).toMatchObject({ ...tone, source: 'ai-base', path: null });
            expect((await Prompt.findById(saved.data.prompt.id)).service).toBe('ai-base');

            await post('/prompts', { name: 'A brief', text: 'Survey by June.', source: 'fs-one', path: '/docs/brief.md' });
            const listed = (await get('/prompts')).data.prompts;
            expect(listed.map((prompt) => prompt.name)).toEqual(['A brief', 'Formal tone']);
            expect(listed[0]).toMatchObject({ source: 'fs-one', path: '/docs/brief.md' });

            const renamed = await patch(`/prompts/${saved.data.prompt.id}`, { name: 'Formal' });
            expect(renamed.data.prompt.name).toBe('Formal');
            expect((await remove(`/prompts/${saved.data.prompt.id}`)).status).toBe(200);
            expect((await get('/prompts')).data.prompts).toHaveLength(1);
        });

        test('a saved instruction carries into any number of chats', async () => {
            const saved = (await post('/prompts', tone)).data.prompt;
            const article = { name: saved.name, text: saved.text };
            const first = await newChat({ model: 'qwen2.5-coder:7b', instructions: [article] });
            const second = await newChat({ model: 'qwen2.5-coder:7b', instructions: [article] });
            await send(first.id, { content: 'one' });
            await send(second.id, { content: 'two' });
            expect(state.chatCalls.map((call) => call.messages[0].content)).toEqual([tone.text, tone.text]);

            await remove(`/prompts/${saved.id}`);
            expect((await get(`/chats/${first.id}`)).data.chat.instructions).toHaveLength(1);
        });

        test('saved instructions belong to their owner', async () => {
            const saved = (await post('/prompts', tone)).data.prompt;
            for (const role of ['owner', 'admin']) {
                await testStartup.loginAsUser(role);
                expect((await get('/prompts')).data.prompts).toEqual([]);
                expect((await patch(`/prompts/${saved.id}`, { name: 'Taken' })).status).toBe(404);
                expect((await remove(`/prompts/${saved.id}`)).status).toBe(404);
            }
            expect((await Prompt.findById(saved.id)).name).toBe('Formal tone');
            expect((await get('/prompts/not-an-id')).status).toBeGreaterThanOrEqual(400);
        });

        test('stops at 100 saved instructions', async () => {
            const owner = (await post('/prompts', tone)).data.prompt;
            const stored = await Prompt.findById(owner.id);
            await Prompt.insertMany(Array.from({ length: 99 }, (_, index) => ({ owner: stored.owner, name: `P${index}`, text: 'x' })));
            const response = await post('/prompts', tone);
            expect(response.status).toBe(422);
            expect(response.data.message).toMatch(/100 saved instructions/);
        });
    });

    describe('Loading a model ahead of the first message', () => {
        test('loads the model the next chat will use and keeps it for the set time', async () => {
            await Setting.create({ keepAliveMinutes: 20 });
            const response = await post('/models/load', {});
            expect(response.status).toBe(202);
            expect(response.data).toMatchObject({ model: 'qwen2.5-coder:7b', ready: false, loading: true });
            await wait(30);
            expect(state.unloaded).toEqual([{ model: 'qwen2.5-coder:7b', keep_alive: '20m', num_ctx: 8192 }]);
        });

        test('loads with the same context size a chat will use, so the first message does not load it again', async () => {
            process.env.TAVILY_API_KEY = 'tvly-test';
            try {
                await post('/models/load', {});
                await wait(30);
                expect(state.unloaded[0].num_ctx).toBe(16384);
                const chat = (await post('/chats', { model: 'qwen2.5-coder:7b' })).data.chat;
                await client.post(`/api/v1/chats/${chat.id}/messages`, { content: 'hi' });
                expect(state.chatCalls[state.chatCalls.length - 1].options.num_ctx).toBe(16384);
            } finally {
                process.env.TAVILY_API_KEY = '';
            }
        });

        test('never loads ahead a model that does not fit the graphics memory, or beside one already there', async () => {
            state.models = [{ name: 'huge:70b', size: 20 * 1024 * MB, details: {} }];
            const load = async () => (await post('/models/load', { name: 'huge:70b' })).data;
            await withHardware({ memoryMb: 32768, gpuMemoryMb: 8192, gpuName: 'Small card' }, async () => {
                expect(await load()).toMatchObject({ ready: false, loading: false });
            });
            await withHardware({ memoryMb: 262144, gpuMemoryMb: 8192, gpuName: 'Small card' }, async () => {
                expect((await load()).loading).toBe(false);
            });
            await withHardware({ memoryMb: 32768, gpuMemoryMb: 25600, gpuName: 'Large card' }, async () => {
                state.running = [{ name: 'other:8b', size: 6 * 1024 * MB, size_vram: 6 * 1024 * MB }];
                expect((await load()).loading).toBe(false);
                state.running = [];
                await wait(30);
                expect(state.unloaded).toEqual([]);
                expect((await load()).loading).toBe(true);
                await wait(30);
                expect(state.unloaded.map((entry) => entry.model)).toEqual(['huge:70b']);
            });
        });

        test('an idle model makes way for a chat that stays open, never one a reply is using', async () => {
            state.models = [{ name: 'next:8b', size: 5 * 1024 * MB, details: {} }, { name: 'other:8b', size: 5 * 1024 * MB, details: {} }, { name: 'huge:70b', size: 60 * 1024 * MB, details: {} }];
            const load = async (name, swap) => (await post('/models/load', { name, ...(swap ? { swap } : {}) })).data;
            await withHardware({ memoryMb: 32768, gpuMemoryMb: 8192, gpuName: 'Small card' }, async () => {
                state.running = [{ name: 'other:8b', size: 6 * 1024 * MB, size_vram: 6 * 1024 * MB }];
                // Opened: nothing is loaded or unloaded yet, and the page is told another model is in the way.
                expect(await load('next:8b')).toMatchObject({ loading: false, inPlace: true });
                await wait(30);
                expect(state.unloaded).toEqual([]);
                // A model that would not fit even alone never takes another's place.
                expect(await load('huge:70b', true)).toMatchObject({ loading: false, inPlace: false });
                expect(state.unloaded).toEqual([]);
                // Still open: the idle one goes first, then this one loads.
                const busyIn = queue.busyIn;
                queue.busyIn = () => true;
                try {
                    expect(await load('next:8b', true)).toMatchObject({ loading: false, inPlace: false });
                    expect(state.unloaded).toEqual([]);
                } finally {
                    queue.busyIn = busyIn;
                }
                const swapped = load('next:8b', true);
                for (let tries = 0; tries < 100 && state.unloaded.length === 0; tries += 1) await wait(20);
                state.running = [];
                expect(await swapped).toMatchObject({ loading: true });
                await wait(30);
                expect(state.unloaded.map((entry) => [entry.model, entry.keep_alive === 0])).toEqual([['other:8b', true], ['next:8b', false]]);
            });
        });

        test('loads a named model', async () => {
            const response = await post('/models/load', { name: 'custom-thing:latest' });
            expect(response.data).toMatchObject({ model: 'custom-thing:latest', loading: true });
        });

        test('does nothing when the model is already in memory', async () => {
            state.running = [{ name: 'qwen2.5-coder:7b', size: 100, size_vram: 100 }];
            const response = await post('/models/load', { name: 'qwen2.5-coder:7b' });
            expect(response.data).toMatchObject({ ready: true, loading: false });
            await wait(30);
            expect(state.unloaded).toEqual([]);
        });

        test('says plainly when Ollama is not running or nothing is installed', async () => {
            state.models = [];
            expect((await post('/models/load', {})).data).toMatchObject({ code: 'NO_MODELS' });
            state.up = false;
            expect((await post('/models/load', {})).status).toBe(503);
        });

        test('needs sign-in', async () => {
            client.clearCookies();
            client.authenticatedAs = null;
            expect((await post('/models/load', {})).status).toBeGreaterThanOrEqual(401);
        });
    });

    describe('A model larger than the computer', () => {
        test('a message to it is refused with the sizes, nothing is saved or loaded, and it is sent on the person\'s word', async () => {
            state.models = [{ name: 'huge:70b', size: 40 * 1024 * MB, details: {} }];
            await withHardware({ memoryMb: 32768, gpuMemoryMb: 8192, gpuName: 'Small card' }, async () => {
                const chat = await newChat({ model: 'huge:70b' });
                const asked = state.chatCalls.length;
                const refused = await post(`/chats/${chat.id}/messages`, { content: 'hi' });
                expect(refused.status).toBe(409);
                expect(refused.data).toMatchObject({ success: false, code: 'NOT_ENOUGH_MEMORY' });
                expect(refused.data.detail).toMatch(/huge:70b needs about 45 GB and .* has about 35 GB for models\. It is larger than this computer can hold, even with nothing else in memory\. Loading it could freeze the whole computer\./);
                expect(state.chatCalls.length).toBe(asked);
                expect((await get(`/chats/${chat.id}`)).data.chat.messages).toEqual([]);

                // What is already in memory there comes with the refusal, so it can be removed.
                state.running = [{ name: 'other:8b', size: 6 * 1024 * MB, size_vram: 6 * 1024 * MB }];
                const again = (await post(`/chats/${chat.id}/messages`, { content: 'hi' })).data;
                expect(again.loaded).toEqual([expect.objectContaining({ name: 'other:8b', state: 'idle', gpuMb: 6144, ramMb: 0, deviceName: expect.any(String) })]);
                expect(again.fitsEmpty).toBe(false);
                expect(again.loaded[0].device).toMatch(/^[0-9a-f]{24}$/);
                state.running = [];

                expect((await send(chat.id, { content: 'hi', anyway: true })).response.status).toBe(200);
                expect(state.chatCalls.length).toBeGreaterThan(asked);

                state.running = [{ name: 'huge:70b', size: 100, size_vram: 100 }];
                expect((await send(chat.id, { content: 'again' })).response.status).toBe(200);
            });
        });
    });

    describe('What is in memory', () => {
        const here = async () => (await get('/devices/memory')).data.computers[0];

        test('each model says what it takes, what it is doing and for how long it has been idle', async () => {
            await Setting.deleteMany({});
            await Setting.create({ keepAliveMinutes: 10 });
            state.running = [{ name: 'qwen2.5-coder:7b', size: 6 * 1024 * MB, size_vram: 4 * 1024 * MB, context_length: 8192, expires_at: new Date(Date.now() + 7 * 60 * 1000).toISOString() }];
            const computer = await here();
            expect(computer).toMatchObject({ online: true, answered: true, role: 'off', lending: null });
            expect(computer.memory.totalMb).toBeGreaterThan(256);
            expect(computer.models).toHaveLength(1);
            expect(computer.models[0]).toMatchObject({ name: 'qwen2.5-coder:7b', source: 'ollama', sizeMb: 6144, gpuMb: 4096, ramMb: 2048, context: 8192, state: 'idle', chat: null });
            // Kept ten minutes after its last use with seven left: three minutes idle, unless a chat used it since.
            expect(computer.models[0].idleMs).toBeLessThan(3.2 * 60 * 1000);

            const chat = await newChat({ model: 'qwen2.5-coder:7b', title: 'Harbour notes' });
            state.chatReply = 'One two three four';
            state.chatHold = true;
            const stream = await openStream(chat.id, { content: 'long request' });
            await stream.until((event) => event.type === 'token');
            const busy = (await here()).models[0];
            expect(busy).toMatchObject({ state: 'answering', chat: { id: chat.id, title: 'Harbour notes' }, usedAt: null, idleMs: null, endsAt: null, replies: 1 });
            // How its context is used: what is sent, part by part, what it has written, and what is left.
            expect(busy.use).toMatchObject({ now: true, chat: null, total: 32768, room: 8192, steps: 1, putAway: 0 });
            expect(busy.use.parts.instructions).toBeGreaterThan(1000);
            expect(busy.use.parts.functions).toBeGreaterThan(500);
            expect(busy.use.parts).toMatchObject({ pages: 0, results: 0, calls: 0, reply: 0 });
            expect(busy.use.parts.conversation).toBeLessThan(30);
            expect(busy.use.parts.writing).toBeGreaterThan(0);
            expect(busy.use.used).toBe(Object.values(busy.use.parts).reduce((sum, tokens) => sum + tokens, 0));
            expect(busy.use.left).toBe(32768 - busy.use.used);

            // One that is answering is left alone, until its reply is to be stopped as well.
            const id = (await here()).id;
            const refused = await post(`/devices/${id}/memory`, { model: 'qwen2.5-coder:7b' });
            expect(refused.status).toBe(409);
            expect(refused.data).toMatchObject({ code: 'MODEL_IN_USE' });
            const before = state.chatAborted;
            const stopping = post(`/devices/${id}/memory`, { model: 'qwen2.5-coder:7b', stop: true });
            await wait(60);
            state.running = [];
            state.chatHold = false;
            expect((await stopping).data).toMatchObject({ removed: true });
            expect(state.chatAborted).toBe(before + 1);
            await stream.finished;
        });

        test('the page a skill says to read before building comes with the skill when it fits, and is named when it does not', async () => {
            const usual = state.contextLength;
            const opened = async (length, id, name) => {
                state.contextLength = length;
                const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: [id] });
                state.toolPlan = [[['open_skill', { skill: name }]]];
                state.chatCalls.length = 0;
                await send(chat.id, { content: 'build it' });
                return state.chatCalls.at(-1).messages.find((message) => message.role === 'tool').content;
            };
            try {
                const hairline = SKILLS.find((skill) => skill.id === 'hairline-hairline-create');
                const text = await opened(32768, hairline.id, hairline.name);
                // The skill's own page comes first, word for word.
                expect(text.startsWith(hairline.text)).toBe(true);
                expect(text).toContain('READ BEFORE YOU BUILD\nkernel.js:\n\n/* hairline kernel sha256:');
                expect(text).toContain('Cam(azDeg, k, S)');
                expect(text.slice(hairline.text.length)).not.toContain('var HL');
                const cad = SKILLS.find((skill) => skill.id === 'cadsmith-make-model');
                expect(await opened(32768, cad.id, cad.name)).toContain('with Locations((0, 0)):\n        Hole(radius=3)');
                expect(await opened(8192, cad.id, cad.name)).toMatch(/READ BEFORE YOU BUILD\nreferences\/build123d-guide\.md \(about [\d,]+ tokens\): read it with open_skill_file before you build\./);
            } finally {
                state.contextLength = usual;
            }
        });

        test('every IN THIS CHAT note names steps its skill still has', () => {
            // A skill updated so a step is renamed or gone fails here, so its note is written again.
            for (const [id, notes] of Object.entries(HERE_NOTES)) {
                const skill = SKILLS.find((one) => one.id === id);
                expect(skill, id).toBeTruthy();
                expect(notes.steps.length).toBeGreaterThan(0);
                for (const [step, here] of notes.steps) {
                    expect(skill.text, `${id}: ${step}`).toContain(step);
                    expect(here.trim().length).toBeGreaterThan(0);
                }
            }
            expect(Object.keys(HERE_NOTES).sort()).toEqual(['anatomy-anatomy', 'cadsmith-edit-model', 'cadsmith-make-mechanism', 'cadsmith-make-model', 'explainer-visual-explainer', 'hairline-hairline-create']);
            // A note is sent only when the function it relies on is offered: the CadSmith, Anatomy and Visual Explainer
            // functions need sandboxes, which the suite has not set up; Hairline's build needs none.
            expect(hereNotes(SKILLS.find((one) => one.id === 'cadsmith-make-model'))).toBe('');
            expect(hereNotes(SKILLS.find((one) => one.id === 'marketing-copywriting'))).toBe('');
            const hairline = hereNotes(SKILLS.find((one) => one.id === 'hairline-hairline-create'));
            expect(hairline).toMatch(/^\n\nIN THIS CHAT\nThese steps of the skill work differently here\. .*\n- 2\. Build: /);
            // A line whose own function is not offered is left out: hairline_read needs sandboxes.
            expect(hairline).not.toContain('0. Source');
        });

        test('the IN THIS CHAT notes come after a skill\'s own text, whole, in parts and in the system message', async () => {
            const hairline = SKILLS.find((skill) => skill.id === 'hairline-hairline-create');
            const notes = hereNotes(hairline);
            const usual = state.contextLength;
            try {
                state.contextLength = 32768;
                const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: [hairline.id] });
                state.toolPlan = [[['open_skill', { skill: hairline.name }]]];
                state.chatCalls.length = 0;
                await send(chat.id, { content: 'build it' });
                const text = state.chatCalls.at(-1).messages.find((message) => message.role === 'tool').content;
                // Nothing is put in front of the skill's own text: the notes follow it, before the pages read first.
                expect(text.startsWith(`${hairline.text}${notes}\n\nREAD BEFORE YOU BUILD\n`)).toBe(true);
            } finally {
                state.contextLength = usual;
            }
            // Opened in parts, the first answer ends with the notes; a part asked for later does not repeat them.
            const first = skillInParts(hairline, 8192).content;
            expect(first.startsWith(skillParts(hairline.text).start)).toBe(true);
            expect(first.endsWith(notes)).toBe(true);
            expect(skillInParts(hairline, 8192, '2').content).not.toContain('IN THIS CHAT');
            // A model that cannot use tools is sent the skill in full, with its notes after it.
            setWordRoom(Infinity);
            state.noTools = true;
            try {
                const plain = await newChat({ model: 'qwen2.5-coder:7b', skills: [hairline.id] });
                state.chatCalls.length = 0;
                await send(plain.id, { content: 'make a Hairline figure of a door on hinges' });
                expect(state.chatCalls[0].messages[0].content).toContain(`${hairline.text}${notes}`);
            } finally {
                state.noTools = false;
            }
        });

        test('a long skill is opened in parts, word for word, by a model with little room, and whole by one with more', async () => {
            const anatomy = SKILLS.find((skill) => skill.id === 'anatomy-anatomy');
            const { start, parts } = skillParts(anatomy.text);
            // Nothing is lost or changed by taking it apart.
            expect([start, ...parts.map((part) => part.text)].join('\n').replace(/\s+/g, ' ').trim()).toBe(anatomy.text.replace(/\s+/g, ' ').trim());
            expect(skillParts('a\n```\n## not a heading\n```\n## One\nx').parts.map((part) => part.title)).toEqual(['One']);
            expect(skillInParts(anatomy, 16384, '99')).toMatchObject({ failed: 'failed' });

            const usual = state.contextLength;
            try {
                state.contextLength = 16384;
                const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['anatomy-anatomy'] });
                state.toolPlan = [[['open_skill', { skill: 'Anatomy' }]], [['open_skill', { skill: 'Anatomy', part: '3' }]], [['open_skill', { skill: 'Anatomy', part: 'Craft rules' }]]];
                state.chatCalls.length = 0;
                const { events } = await send(chat.id, { content: 'draw a pump' });
                const given = state.chatCalls.at(-1).messages.filter((message) => message.role === 'tool').map((message) => message.content);
                expect(given[0].startsWith(start)).toBe(true);
                expect(estimateTokens(given[0])).toBeLessThan(3300);
                expect(given[0]).toMatch(/This skill is long, so it comes in parts\.[\s\S]*- \d+\. References \(about [\d,]+ tokens\)[\s\S]*part set to its number\./);
                expect(given[1]).toBe(`Anatomy, part 3 of ${parts.length}\n\n${parts[2].text}`);
                expect(given[2]).toContain(parts.find((part) => part.title.startsWith('Craft rules')).text);
                expect(events.at(-1).reply.steps.map((step) => step.input)).toEqual(['Anatomy', 'Anatomy, part 3', 'Anatomy, part Craft rules']);
                // It is not sent whole from then on either. Anatomy is a build skill, so once it is opened the chat is
                // offered only its build list, without open_skill (study R8).
                state.chatCalls.length = 0;
                await send(chat.id, { content: 'and a valve' });
                expect(JSON.stringify(state.chatCalls[0].messages)).not.toContain(parts[5].text.slice(0, 80).replace(/"/g, ''));
                expect((state.chatCalls[0].tools || []).map((tool) => tool.function.name)).not.toContain('open_skill');

                state.contextLength = 131072;
                const roomy = await newChat({ model: 'qwen2.5-coder:7b', skills: ['anatomy-anatomy'], options: { num_ctx: 131072 } });
                state.toolPlan = [[['open_skill', { skill: 'Anatomy' }]]];
                state.chatCalls.length = 0;
                await send(roomy.id, { content: 'draw a pump' });
                expect(state.chatCalls.at(-1).messages.find((message) => message.role === 'tool').content.startsWith(anatomy.text)).toBe(true);
            } finally {
                state.contextLength = usual;
            }
        });

        test('an idle model says how its last reply used its context, with what its tools gave back, until the chat is deleted', async () => {
            state.running = [{ name: 'qwen2.5-coder:7b', size: 100, size_vram: 100 }];
            const chat = await newChat({ model: 'qwen2.5-coder:7b', title: 'Sums' });
            state.toolPlan = [[['calculator', { expression: '6 * 7' }]]];
            const { events } = await send(chat.id, { content: 'what is 6 * 7' });
            const told = events.filter((event) => event.type === 'context').map((event) => event.context);
            expect(told.length).toBeGreaterThanOrEqual(2);
            expect(told.at(-1)).toMatchObject({ steps: 2 });
            const { use } = (await here()).models[0];
            expect(use).toMatchObject({ now: false, chat: { id: chat.id, title: 'Sums' }, steps: 2 });
            expect(use.parts.results).toBeGreaterThan(0);
            expect(use.parts.calls).toBeGreaterThan(0);
            await client.delete(`/api/v1/chats/${chat.id}`);
            expect((await here()).models[0].use).toBeNull();
        });

        test('what a model wrote while it worked does not count against the chat once the reply is there', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            await send(chat.id, { content: 'hello' });
            await Chat.updateOne({ _id: chat.id }, { $set: { 'messages.1.stats.evalCount': 60608, 'messages.1.stats.promptEvalCount': 5648 } });
            const { context } = (await get(`/chats/${chat.id}`)).data.chat;
            expect(context.usedTokens).toBeLessThan(7000);
            expect(context.percent).toBeLessThan(40);
        });

        test('a model still loading for a reply is shown as loading', async () => {
            state.running = [];
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatReply = 'One two';
            state.chatHold = true;
            const stream = await openStream(chat.id, { content: 'hello' });
            await stream.until((event) => event.type === 'token');
            expect((await here()).models).toEqual([expect.objectContaining({ name: 'qwen2.5-coder:7b', state: 'loading', sizeMb: null })]);
            state.chatHold = false;
            await stream.finished;
        });

        test('an idle model is removed, and bad requests are refused', async () => {
            state.running = [{ name: 'qwen2.5-coder:7b', size: 100, size_vram: 100 }];
            const { id } = await here();
            const removing = post(`/devices/${id}/memory`, { model: 'qwen2.5-coder:7b' });
            for (let tries = 0; tries < 100 && state.unloaded.length === 0; tries += 1) await wait(20);
            state.running = [];
            expect((await removing).data).toMatchObject({ success: true, removed: true, computer: { id, models: [] } });
            expect(state.unloaded).toEqual([{ model: 'qwen2.5-coder:7b', keep_alive: 0 }]);

            expect((await post(`/devices/${id}/memory`, {})).status).toBe(400);
            expect((await post('/devices/aaaaaaaaaaaaaaaaaaaaaaaa/memory', { model: 'x' })).status).toBe(404);
            client.clearCookies();
            client.authenticatedAs = null;
            expect((await get('/devices/memory')).status).toBeGreaterThanOrEqual(401);
        });
    });

    describe('Searching the web', () => {
        const withKey = async (work) => {
            process.env.TAVILY_API_KEY = 'tvly-test';
            try {
                return await work();
            } finally {
                process.env.TAVILY_API_KEY = '';
            }
        };

        beforeAll(() => {
            setSearchFetch(async (url, options = {}) => {
                state.searchUrls.push(String(url));
                const sent = options.body ? JSON.parse(options.body) : null;
                const asked = sent ? sent.query : new URL(url).searchParams.get('q');
                state.searchRequests.push({ method: options.method || 'GET', key: options.headers?.Authorization || null, body: sent });
                if (state.searchFails && !state.searchStatus) throw new Error('ECONNREFUSED');
                if (state.searchFails) return { ok: false, status: state.searchStatus };
                if (state.enginesLimited) return { ok: false, status: 432 };
                state.searches.push(asked);
                const first = state.freshResults ? `https://fresh.example/${state.searches.length}/files/duck.glb` : 'https://models.example/duck';
                const results = Array.from({ length: 8 }, (_, index) => ({ title: index ? `Other ${index}` : 'Duck model', url: index ? `https://other.example/${index}` : first, content: `A duck in glTF format. ${asked}`, engine: 'x' }));
                if (state.junkResults) results.push({ title: 'Free online games', url: 'https://games.example/', content: 'Play free games now.', engine: 'x' }, { title: 'Duck pond model railway', url: 'https://railway.example/duck', content: 'A model of a duck pond.', engine: 'x' });
                if (state.junkResults) results.splice(0, 8);
                return { ok: true, status: 200, json: async () => ({ results }) };
            });
            setRemoteTransport({
                lookup: async (host) => [{ address: host === 'intranet.example' ? '10.0.0.5' : '93.184.216.34', family: 4 }],
                request: async (url) => {
                    state.fetches.push(url.href);
                    if (url.href.endsWith('/files/duck.glb')) return { status: 200, headers: { 'content-type': 'model/gltf-binary' }, stream: Readable.from([Buffer.from('glb')]) };
                    if (url.href.includes('missing')) return { status: 404, headers: {}, stream: Readable.from([]) };
                    if (url.href === 'https://raw.githubusercontent.com/owner/repo/main/data.csv') return { status: 200, headers: { 'content-type': 'text/plain' }, stream: Readable.from([Buffer.from('a,b')]) };
                    if (url.href.endsWith('/icon.png')) return { status: 200, headers: { 'content-type': 'image/png', 'content-length': '900' }, stream: Readable.from([Buffer.from('png')]) };
                    if (url.host === 'other.example') return { status: 200, headers: { 'content-type': 'text/html' }, stream: Readable.from([Buffer.from('<html><body><a href="https://models.example/files/missing.glb">a</a><a href="https://models.example/files/page.glb">b</a><img src="/icon.png"><a href="https://github.com/owner/repo/blob/main/data.csv">c</a><script>window.data = {"file":"https:\\/\\/models.example\\/hidden\\/files\\/duck.glb"}</script></body></html>')]) };
                    return { status: 200, headers: { 'content-type': 'text/html; charset=utf-8' }, stream: Readable.from([Buffer.from("<html><head><title>Duck &amp; friends</title><style>p{color:red}</style></head><body><p>Download the duck below.</p><a href=\"/files/duck.glb\">file</a> <a href=\"https://models.example/about\">about</a><script>evil()</script></body></html>")]) };
                }
            });
        });

        afterAll(() => {
            setSearchFetch(null);
            setRemoteTransport(null);
        });
        const search = ['web_search', { query: 'duck 3d model' }];
        const fetchPage = ['web_fetch', { url: 'https://models.example/duck' }];

        test('a chat too long to send is compressed in place and carries on, instead of being refused', async () => {
            const usual = state.contextLength;
            state.contextLength = 4096;
            state.memoryCalls = [];
            state.memoryReply = '- The user is planning a duck pond.';
            try {
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                // Thirty messages already in the chat: far more than the model can read at once.
                const long = (n) => `${n} ${'word '.repeat(120)}`;
                const earlier = Array.from({ length: 30 }, (_, n) => ({ role: n % 2 === 0 ? 'user' : 'assistant', content: long(n), model: 'qwen2.5-coder:7b' }));
                await Chat.updateOne({ _id: chat.id }, { $set: { messages: earlier } });
                state.chatCalls.length = 0;
                const { response, events } = await send(chat.id, { content: 'What size is the pond?' });
                expect(response.status).toBe(200);
                expect(events.some((event) => event.type === 'error')).toBe(false);
                // The older messages became the memory, by the chat's own model, before the message was sent (the usual fold after
                // the reply may add to it).
                expect(state.memoryCalls.length).toBeGreaterThanOrEqual(1);
                const sent = state.chatCalls.at(-1).messages;
                expect(sent[0].content).toContain(state.memoryReply);
                expect(sent.at(-1).content).toBe('What size is the pond?');
                const saved = await Chat.findById(chat.id);
                expect(saved.memory).toBe(state.memoryReply);
                expect(saved.memoryThrough).toBeGreaterThan(0);
                // The person still sees every message, with the reply after them.
                expect(saved.messages).toHaveLength(32);
            } finally {
                state.contextLength = usual;
                state.memoryReply = null;
            }
        });

        test('a long chat folds its older messages into a memory, sends the memory and the recent messages, and drops it when an edit reaches back', async () => {
            const usual = state.contextLength;
            state.contextLength = 4096;
            state.memoryCalls = [];
            state.memoryReply = '- The user is planning a duck pond.\n- The pond is 3 m across.';
            try {
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                const say = (n) => `${n} ${'word '.repeat(120)}`;
                for (const n of [1, 2, 3]) await send(chat.id, { content: say(n) });
                // Under the threshold, or with nothing older than the last six messages, nothing is folded.
                expect(state.memoryCalls).toHaveLength(0);
                await send(chat.id, { content: say(4) });
                let saved = null;
                for (let tries = 0; tries < 100; tries += 1) {
                    saved = await Chat.findById(chat.id);
                    if (saved.memoryThrough > 0) break;
                    await wait(20);
                }
                // The first exchange is folded, by the chat's own model, with the last six messages kept word for word.
                expect(saved.memoryThrough).toBe(2);
                expect(saved.memory).toBe(state.memoryReply);
                expect(state.memoryCalls).toHaveLength(1);
                expect(state.memoryCalls[0]).toMatchObject({ model: 'qwen2.5-coder:7b', stream: false });
                const asked = state.memoryCalls[0].messages[0].content;
                expect(asked).toMatch(/^Rewrite the memory of this conversation/);
                expect(asked).toContain(`The messages to add:\nUser: ${say(1).trim()}`);
                expect(asked).not.toContain('User: 2 ');

                // The next message is sent with the memory, and only the messages after it.
                state.chatCalls.length = 0;
                await send(chat.id, { content: say(5) });
                const sent = state.chatCalls[0].messages;
                expect(sent[0]).toMatchObject({ role: 'system', content: expect.stringContaining(`Memory of the earlier part of this conversation (those messages are not repeated below):\n${state.memoryReply}`) });
                expect(sent.filter((message) => message.role === 'user').map((message) => message.content.split(' ')[0])).toEqual(['2', '3', '4', '5']);
                const shownChat = (await get(`/chats/${chat.id}`)).data.chat;
                expect(shownChat.memoryThrough).toBeGreaterThanOrEqual(2);
                expect(shownChat.memory).toBe(state.memoryReply);
                expect((await get(`/chats/${chat.id}`)).data.chat.messages).toHaveLength(10);
                // Repeating the memory is repeating the person's own words, never "copied from its instructions".
                const replyBefore = state.chatReply;
                state.chatReply = 'You told me the user is planning a duck pond and the pond is 3 m across.';
                const recalled = (await send(chat.id, { content: 'what was I planning?' })).events.at(-1).reply;
                state.chatReply = replyBefore;
                expect(recalled.steps.map((step) => step.tool)).not.toContain('Reply check');
                expect((await Chat.findById(chat.id)).messages).toHaveLength(12);

                // Editing a message the memory covers drops the memory.
                await send(chat.id, { content: 'new first', editIndex: 0 });
                const edited = await Chat.findById(chat.id);
                expect(edited.memoryThrough).toBe(0);
                expect(edited.memory).toBe('');

                // Short messages fold too when what the model was really sent (functions included) passes the threshold:
                // the fold reads the same count as the context bar.
                state.memoryCalls = [];
                const measured = await newChat({ model: 'qwen2.5-coder:7b' });
                for (const n of [1, 2, 3]) await send(measured.id, { content: `${n} short` });
                expect(state.memoryCalls).toHaveLength(0);
                state.promptCount = 3000;
                await send(measured.id, { content: '4 short' });
                let held = null;
                for (let tries = 0; tries < 100; tries += 1) {
                    held = await Chat.findById(measured.id);
                    if (held.memoryThrough > 0) break;
                    await wait(20);
                }
                expect(held.memoryThrough).toBe(2);
                expect(state.memoryCalls).toHaveLength(1);
            } finally {
                state.contextLength = usual;
                state.memoryReply = null;
                state.promptCount = 0;
            }
        });

        test('within a reply, a tool result the model has moved past is put away, and the same call brings it back whole', async () => {
            await withKey(async () => {
                // The search repeats the query in each result, so a long query makes a result long enough to put away.
                const ask = (n) => `duck model ${n} in glTF with a rig and textures`;
                state.toolPlan = [...[0, 1, 2, 3].map((n) => [['web_search', { query: ask(n) }]]), [['web_search', { query: ask(0) }]]];
                state.chatReply = 'Here are the ducks.';
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                const { events: list } = await send(chat.id, { content: 'find duck models' });
                expect(list.at(-1).type).toBe('done');
                // The repeated search is not run again.
                expect(state.searches).toEqual([0, 1, 2, 3].map(ask));
                const results = state.chatCalls.at(-1).messages.filter((message) => message.role === 'tool');
                expect(results).toHaveLength(5);
                // Three steps back or more: put away, saying how to get it back. The last two steps stay whole.
                expect(results[0].content).toMatch(/^\[Put away to save room: what web_search returned for \{"query":"duck model 0 in glTF with a rig and textures"\}, [\d,]+ characters, read \d steps ago\. Call web_search again with exactly the same input to see it again, or keep what you need with save_note\.\]$/);
                expect(results[1].content).toMatch(/^\[Put away to save room: what web_search returned for \{"query":"duck model 1 in glTF/);
                for (const kept of results.slice(2, 4)) expect(kept.content).not.toMatch(/^\[Put away/);
                // Asked for again, the put-away result comes back whole, not as a reminder.
                expect(results[4].content).not.toMatch(/^\[Put away|^You already called/);
                expect(results[4].content).toContain('duck model 0');
                expect(results[4].content.length).toBeGreaterThan(600);
            });
        });

        test('a reply never sends more than the model can read: read results are put away early and an unread one is cut', async () => {
            const usual = state.contextLength;
            try {
                await withKey(async () => {
                    state.contextLength = 5000;
                    const ask = (n) => `duck ${n} ${'with a rig and textures '.repeat(90)}`.trim();
                    state.toolPlan = [0, 1, 2].map((n) => [['web_search', { query: ask(n) }]]);
                    state.chatReply = 'Here are the ducks.';
                    const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                    const { events: list } = await send(chat.id, { content: 'find duck models' });
                    expect(list.at(-1).type).toBe('done');
                    for (const call of state.chatCalls) {
                        const tokens = call.messages.reduce((sum, message) => sum + Math.ceil(String(message.content || '').length / 4) + 4, 0);
                        expect(tokens).toBeLessThanOrEqual(5000 - 2048);
                    }
                    const results = state.chatCalls.at(-1).messages.filter((message) => message.role === 'tool');
                    expect(results[0].content).toMatch(/^\[Put away to save room/);
                    expect(results[2].content).toContain('duck 2');
                    expect(results.some((result) => /\[Cut here: the last [\d,]+ characters are more than this model can read at once/.test(result.content))).toBe(true);
                });
            } finally {
                state.contextLength = usual;
            }
        });

        test('a reply cut short with nothing written and no more room to give puts away what was read, then is asked again', async () => {
            const usual = state.contextLength;
            try {
                await withKey(async () => {
                    state.contextLength = 5000;
                    const ask = (n) => `duck ${n} ${'with a rig and textures '.repeat(40)}`.trim();
                    state.toolPlan = [0, 1].map((n) => [['web_search', { query: ask(n) }]]);
                    // After the two searches the model starts something too long for the room left, such as a long
                    // function call, and is cut off with nothing written.
                    state.endings = ['length', 'stop'];
                    state.replyPlan = ['', 'Here are the ducks.'];
                    const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                    state.chatCalls.length = 0;
                    const { events: list } = await send(chat.id, { content: 'find duck models' });
                    expect(list.at(-1)).toMatchObject({ type: 'done' });
                    expect(list.at(-1).reply.content).toBe('Here are the ducks.');
                    expect(list.at(-1).reply.error).toBeNull();
                    expect(list.some((event) => event.type === 'note' && event.text === 'Making room for a longer reply and trying again…')).toBe(true);
                    const tokens = (call) => call.messages.reduce((sum, message) => sum + Math.ceil(String(message.content || '').length / 4) + 4, 0);
                    expect(state.chatCalls).toHaveLength(4);
                    expect(state.chatCalls[3].messages.filter((message) => message.role === 'tool').every((result) => /^\[Put away to save room/.test(result.content))).toBe(true);
                    expect(tokens(state.chatCalls[3])).toBeLessThanOrEqual(5000 - 4096);
                });
            } finally {
                state.contextLength = usual;
                state.endings = [];
                state.replyPlan = [];
            }
        });

        test('a model frees its own room in the middle of a reply: what it read is put away, what it wrote in keep stays, and it is told when little is left', async () => {
            const usual = state.contextLength;
            try {
                state.contextLength = 13000;
                const file = ['open_skill_file', { skill: 'anatomy-anatomy', file: 'examples/dial-indicator/build.mjs' }];
                const keep = 'kit functions: cameraOf(opts), slabOf(plan, z, h). Base 40 x 20. Next: write the script.';
                const results = async (plan) => {
                    const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'anatomy-anatomy'] });
                    state.chatCalls.length = 0;
                    state.toolPlan = plan;
                    const { events } = await send(chat.id, { content: 'draw it' });
                    const { messages } = state.chatCalls.at(-1);
                    return { told: messages.filter((message) => message.role === 'tool').map((message) => message.content), messages, reply: events.at(-1).reply };
                };
                state.chatReply = 'Drawn.';
                const read = await results([[file], [['calculator', { expression: '1 + 1' }]]]);
                expect(state.toolsSeen.at(-1).map((tool) => tool.function.name)).toContain('compress_context');
                expect(read.told[0]).toContain('iso-kit.mjs');
                expect(read.told[1]).toMatch(/\[Room: about [\d,]+ of [\d,]+ tokens are left for what you write next\. compress_context frees about [\d,]+ more\.\]$/);

                // Put away, and what it wrote is still in its own call; the same call gives the file back whole.
                const pressed = await results([[file], [['compress_context', { keep }]]]);
                expect(pressed.told[0]).toMatch(/^\[Put away to save room: what open_skill_file returned/);
                expect(pressed.told[1]).toMatch(/^Put away: about [\d,]+ tokens are free again\./);
                expect(JSON.stringify(pressed.messages.filter((message) => message.tool_calls))).toContain('Base 40 x 20');
                const again = await results([[file], [['compress_context', { keep }]], [file], [['compress_context', { keep: 'short' }]]]);
                expect(again.told[2]).toContain('iso-kit.mjs');
                expect(again.told[3]).toMatch(/^Nothing was put away\. Write in keep what you still need/);
                expect(again.reply.steps.map((step) => step.tool)).toEqual(['Skill file', 'Make room', 'Skill file', 'Make room']);

                // A file that came with the skill is not given a second time, until the page is put away.
                state.contextLength = 65536;
                const skill = ['open_skill', { skill: 'Anatomy' }];
                expect((await results([[skill]])).told[0]).toContain('iso-kit.mjs');
                const { told } = await results([[skill], [file], [['compress_context', { keep }]], [file]]);
                expect(told[0]).toMatch(/^\[Put away to save room/);
                expect(told[1]).toMatch(/^You already have examples\/dial-indicator\/build\.mjs/);
                expect(told[3]).toContain('iso-kit.mjs');
            } finally {
                state.contextLength = usual;
                state.toolPlan = [];
            }
        });

        test('a model keeps notes with save_note: they go with every later message, a key replaces, and empty text removes', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.toolPlan = [[['save_note', { key: 'battery', text: '36 V, 14 Ah' }], ['save_note', { key: 'motor', text: '250 W hub' }]]];
            const { events: first } = await send(chat.id, { content: 'remember the battery and motor' });
            expect(first.filter((event) => event.type === 'tool').map((event) => event.tool)).toEqual(['Note', 'Note']);
            expect((await get(`/chats/${chat.id}`)).data.chat.notes.map(({ key, text }) => ({ key, text }))).toEqual([{ key: 'battery', text: '36 V, 14 Ah' }, { key: 'motor', text: '250 W hub' }]);
            // A word or two is a reply put in a note ("hi" for "Say hi in three words"): it is refused.
            state.chatCalls.length = 0;
            state.toolPlan = [[['save_note', { key: 'greeting', text: 'hi' }]]];
            await send(chat.id, { content: 'Say hi in three words.' });
            expect(state.chatCalls[1].messages.at(-1)).toMatchObject({ role: 'tool', content: expect.stringMatching(/^Nothing was kept: a note holds a fact/) });
            expect((await get(`/chats/${chat.id}`)).data.chat.notes.map(({ key }) => key)).toEqual(['battery', 'motor']);

            state.chatCalls.length = 0;
            state.toolPlan = [[['save_note', { key: 'battery', text: '48 V, 14 Ah' }], ['save_note', { key: 'motor', text: '' }]]];
            await send(chat.id, { content: 'it is 48 V, and forget the motor' });
            // The notes as they stood go with the message; the changes are kept for the next.
            expect(state.chatCalls[0].messages[0].content).toContain('Notes saved in this chat with save_note:\n- battery: 36 V, 14 Ah\n- motor: 250 W hub');
            state.chatCalls.length = 0;
            await send(chat.id, { content: 'thanks' });
            expect(state.chatCalls[0].messages[0].content).toContain('Notes saved in this chat with save_note:\n- battery: 48 V, 14 Ah');
            expect(state.chatCalls[0].messages[0].content).not.toContain('motor');
        });

        test('is off without a search address: no tools are offered, the page is told so, and the model gets no extra instruction', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            await send(chat.id, { content: 'find a duck model' });
            expect(state.chatCalls[0].tools).toBeUndefined();
            expect(COMPONENT_GUIDE).not.toMatch(/web_search/);
            expect(state.chatCalls[0].options.num_ctx).toBe(8192);
            expect((await get('/models')).data.webSearch).toBe(false);
        });

        test('with a search address, both tools are offered with more room to read, and nothing of Mollama\'s own tells the model how to use them', async () => {
            await withKey(async () => {
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                await send(chat.id, { content: 'find a duck model' });
                const request = state.chatCalls[0];
                expect(request.tools.map((tool) => tool.function.name)).toEqual(['web_search', 'web_fetch']);
                // Only the user's message is left once the default skill and the date are taken off: no search rules.
                expect(request.messages.map((message) => message.role)).toEqual(['user']);
                expect(request.options.num_ctx).toBe(16384);

                // The guidance for searching is a skill the chat may turn on. A model that can use tools is handed its name
                // and description, not its text, and a call to web_search is never mistaken for opening it.
                state.chatCalls.length = 0;
                state.toolPlan = [[search]];
                const guided = await newChat({ model: 'qwen2.5-coder:7b', skills: ['search-web-search'] });
                const { events: steps } = await send(guided.id, { content: 'find a duck model' });
                expect(state.chatCalls[0].messages.map((message) => message.role)).toEqual(['user']);
                const opener = state.chatCalls[0].tools.find((tool) => tool.function.name === 'open_skill');
                expect(opener.function.description).toMatch(/\n- Web Search: When to search the web/);
                expect(opener.function.parameters.properties.skill.enum).toEqual(['Web Search']);
                expect(steps.filter((event) => event.type === 'tool').map((event) => event.tool)).toEqual(['web_search']);
                expect((await get('/models')).data.webSearch).toBe(true);
            });
        });

        test('with web search on, its page reader stands in for the built-in one, so only one of the two is offered', async () => {
            await withKey(async () => {
                state.toolsSeen = [];
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                await send(chat.id, { content: 'find a duck model' });
                expect(state.toolsSeen[0].map((tool) => tool.function.name)).toEqual(['web_search', 'web_fetch', 'open_component', 'open_skill_file', 'open_skill', 'find_skill', 'ask_user', 'save_note', 'compress_context', 'list_my_files', 'read_my_file', 'save_to_files', 'date_time', 'calculator']);

                // It is always on: a chat that was once switched off searches like any other.
                state.toolsSeen = [];
                const quiet = await newChat({ model: 'qwen2.5-coder:7b', webSearch: false });
                await Chat.updateOne({ _id: quiet.id }, { $set: { webSearch: false } });
                await send(quiet.id, { content: 'find a duck model' });
                expect(state.toolsSeen[0].map((tool) => tool.function.name).slice(0, 2)).toEqual(['web_search', 'web_fetch']);
            });
        });

        test('a model that cannot use tools is not offered them', async () => {
            await withKey(async () => {
                setWordRoom(Infinity);
                state.noTools = true;
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                await send(chat.id, { content: 'find a duck model' });
                expect(state.chatCalls[0].tools).toBeUndefined();
            });
        });

        test('searches, reads a page, then answers from what it found', async () => {
            await withKey(async () => {
                state.toolPlan = [[search], [fetchPage]];
                state.chatReply = 'Here is the duck.';
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                const { events: list } = await send(chat.id, { content: 'find a duck model' });

                expect(list.filter((event) => event.type === 'tool')).toEqual([
                    { type: 'tool', tool: 'web_search', input: 'duck 3d model' },
                    { type: 'tool', tool: 'web_fetch', input: 'https://models.example/duck' }
                ]);
                expect(state.searches).toEqual(['duck 3d model']);
                expect(state.searchUrls).toEqual(['https://api.tavily.com/search']);
                expect(state.fetches).toEqual(['https://models.example/duck']);
                expect(state.chatCalls).toHaveLength(3);

                const last = state.chatCalls[2].messages;
                const results = last.filter((message) => message.role === 'tool');
                expect(results.map((message) => message.tool_name)).toEqual(['web_search', 'web_fetch']);
                expect(results[0].content).toContain('https://models.example/duck');
                expect(JSON.parse(results[0].content)).toHaveLength(5);
                expect(JSON.parse(results[1].content)).toEqual({ title: 'Duck & friends', content: 'Download the duck below.\nfile about', links: ['https://models.example/files/duck.glb', 'https://models.example/about'] });
                expect(last.filter((message) => message.role === 'assistant' && message.tool_calls)).toHaveLength(2);

                const done = list[list.length - 1];
                expect(done).toMatchObject({ type: 'done', reply: { content: 'Here is the duck.' } });
                expect(done.reply.steps).toEqual([
                    { tool: 'web_search', input: 'duck 3d model', failed: null, answer: expect.any(String) },
                    { tool: 'web_fetch', input: 'https://models.example/duck', failed: null, answer: expect.any(String) }
                ]);
                expect((await get(`/chats/${chat.id}`)).data.chat.messages[1].steps).toHaveLength(2);
            });
        });

        test('accepts tool arguments written as text, and refuses to read something that is not a web address', async () => {
            await withKey(async () => {
                state.toolPlan = [[['web_search', '{"query":"duck"}'], ['web_fetch', { url: 'file:///etc/passwd' }]]];
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                await send(chat.id, { content: 'find a duck model' });
                expect(state.searches).toEqual(['duck']);
                expect(state.fetches).toEqual([]);
                expect(state.chatCalls[1].messages.filter((message) => message.role === 'tool')[1].content).toMatch(/https/);
            });
        });

        test('a failed search is told to the model, and the reply still finishes', async () => {
            await withKey(async () => {
                state.searchFails = true;
                state.toolPlan = [[search]];
                state.chatReply = 'I could not look that up.';
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                const { events: list } = await send(chat.id, { content: 'find a duck model' });
                expect(state.chatCalls[1].messages.find((message) => message.role === 'tool').content).toBe(`Error: The search service could not be reached. (ECONNREFUSED)
${NOTHING_CAME}`);
                expect(list[list.length - 1]).toMatchObject({ type: 'done', reply: { content: 'I could not look that up.', error: null } });
                expect(list.find((event) => event.type === 'toolFailed').failed).toBe('unreachable');
            });
        });

        test.each([[403, 'refused', 'The search service refused the request.'], [429, 'limited', 'The search service is limiting requests right now.']])('a search answered with %i is told to the model plainly and kept on the reply', async (status, failed, said) => {
            await withKey(async () => {
                state.searchFails = true;
                state.searchStatus = status;
                state.toolPlan = [[search]];
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                const { events: list } = await send(chat.id, { content: 'find a duck model' });
                expect(state.chatCalls[1].messages.find((message) => message.role === 'tool').content).toBe(`Error: ${said} (status ${status})
${NOTHING_CAME}`);
                expect(list.find((event) => event.type === 'toolFailed').failed).toBe(failed);
                expect(list[list.length - 1].reply.steps[0].failed).toBe(failed);
                expect((await get(`/chats/${chat.id}`)).data.chat.messages[1].steps[0].failed).toBe(failed);
            });
        });

        test('tool calls a model writes as text are run as calls and kept out of the reply', async () => {
            await withKey(async () => {
                state.toolsAsText = true;
                state.toolPlan = [[search, ['web_search', { query: 'second' }], ['web_search', { query: 'third' }], ['web_search', { query: 'fourth' }], ['web_search', { query: 'fifth' }]], [fetchPage]];
                state.chatReply = 'Here is the duck.';
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                const { events: list } = await send(chat.id, { content: 'find a duck model' });
                expect(state.searches).toEqual(['duck 3d model', 'second', 'third', 'fourth', 'fifth']);
                expect(state.fetches).toEqual(['https://models.example/duck']);
                expect(list.filter((event) => event.type === 'replace')).toEqual([{ type: 'replace', text: '' }, { type: 'replace', text: '' }]);
                const done = list[list.length - 1];
                expect(done.reply.content).toBe('Here is the duck.');
                expect(done.reply.steps).toHaveLength(6);
                const second = state.chatCalls[1].messages;
                expect(second.find((message) => message.tool_calls).tool_calls).toHaveLength(5);
                expect(second.filter((message) => message.role === 'tool')).toHaveLength(5);
            });
        });

        test('fixed colours are found in what a model wrote, and the app\'s variables are not', () => {
            const own = '<style>body{background:var(--app-background, #ffffff);color:var(--app-text)} .a{border-color:color-mix(in srgb, var(--app-text) 30%, transparent);box-shadow:0 1px 2px rgba(0,0,0,.1)}</style><svg><rect fill="var(--app-primary)"/><use href="#base"/><path stroke="currentColor" fill="none"/></svg><script>const c = "#4a5568";</script>';
            expect(fixedColours(own)).toEqual({ count: 0, colours: [] });
            expect(fixedColours('<svg><rect fill="#4A5568"/><rect fill="#4a5568"/><path stroke="red"/><g style="color: rgb(1, 2, 3)"/></svg>')).toEqual({ count: 4, colours: ['#4a5568', 'rgb(1, 2, 3)', 'red'] });
            expect(fixedColours('<p>A red door, number #123 on the list</p>').colours).not.toContain('red');
        });

        test('a call written as text is read in each common form, for any function offered, and words about a function are left alone', () => {
            const tools = [
                { function: { name: 'hairline_build', parameters: { properties: { code: { type: 'string' } }, required: ['code'] } } },
                { function: { name: 'pubmed_search', parameters: { properties: { query: { type: 'string' }, max: { type: 'integer' } } } } }
            ];
            const search = { function: { name: 'pubmed_search', arguments: { query: 'heart failure', max: 3 } } };
            const json = '{"name": "pubmed_search", "arguments": {"query": "heart failure", "max": 3}}';
            const forms = [
                json,
                `<tool_call>\n${json}\n</tool_call>`,
                '```json\n' + json + '\n```',
                json.replace('arguments', 'parameters'),
                `<|python_tag|>${json.replace('arguments', 'parameters')}<|eom_id|>`,
                `[TOOL_CALLS] [${json}]</s>`.replace('</s>', ''),
                '[TOOL_CALLS]pubmed_search[ARGS]{"query": "heart failure", "max": 3}',
                `<|tool_call|>[${json}]<|/tool_call|>`,
                '<tool_call>\n<function=pubmed_search>\n<parameter=query>\nheart failure\n</parameter>\n<parameter=max>\n3\n</parameter>\n</function>\n</tool_call>',
                '<tool_call>pubmed_search\n<arg_key>query</arg_key>\n<arg_value>heart failure</arg_value>\n<arg_key>max</arg_key>\n<arg_value>3</arg_value>\n</tool_call>',
                '<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>function<｜tool▁sep｜>pubmed_search\n```json\n{"query": "heart failure", "max": 3}\n```<｜tool▁call▁end｜><｜tool▁calls▁end｜>',
                '<｜tool▁calls▁begin｜><｜tool▁call▁begin｜>pubmed_search<｜tool▁sep｜>{"query": "heart failure", "max": 3}<｜tool▁call▁end｜><｜tool▁calls▁end｜>',
                '{"type": "function", "function": {"name": "pubmed_search", "arguments": "{\\"query\\": \\"heart failure\\", \\"max\\": 3}"}}',
                '```tool_code\npubmed_search(query="heart failure", max=3)\n```',
                '[pubmed_search(query=\'heart failure\', max=3)]'
            ];
            for (const form of forms) {
                expect([form, readTextCalls(form, tools)]).toEqual([form, { calls: [search], text: '' }]);
                expect([form, readTextCalls(`Let me look.\n\n${form}`, tools)]).toEqual([form, { calls: [search], text: 'Let me look.' }]);
            }
            // Code with braces, quotes and marks of its own comes through whole.
            const code = 'const a = { b: "c" };\nif (a < 2) { d(`${a}`); }\nhairline({ name: "x" });';
            expect(readTextCalls(`<function=hairline_build>\n<parameter=code>\n${code}\n</parameter>\n</function>`, tools).calls[0].function.arguments.code).toBe(code);
            expect(readTextCalls(JSON.stringify({ name: 'hairline_build', arguments: { code } }), tools).calls[0].function.arguments.code).toBe(code);
            // Two at the end, and one in marks with a guess at its result after it.
            expect(readTextCalls(`${json}\n${json}`, tools).calls).toHaveLength(2);
            expect(readTextCalls(`Looking.\n<tool_call>${json}</tool_call>\nThe search found 12 papers.`, tools)).toEqual({ calls: [search], text: 'Looking.' });
            // Not calls: words about one, an example in the middle, an unknown function, input that lacks what it needs,
            // a call cut off, and a component block.
            for (const text of ['You could use pubmed_search(query) here.', `An example is ${json} and then you read it.`, '{"name": "delete_everything", "arguments": {}}', '{"name": "hairline_build", "arguments": {"title": "x"}}', '{"name": "pubmed_search", "arguments": {"query": "cut', '```component\n<Flow>\n<Node id="a" />\n</Flow>\n```', 'Plain words.', '']) {
                expect([text, readTextCalls(text, tools)]).toEqual([text, { calls: [], text }]);
            }
        });

        test('a model that lists no functions is told of them in words when it has room, and a service that refuses them is asked again in words', async () => {
            setWordRoom(null);
            state.noTools = true;
            const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'hairline-hairline-create'] });
            state.chatCalls.length = 0;
            state.say = [{ text: '<call name="open_skill_file"><arg name="skill">hairline-hairline-create</arg><arg name="file">rules.md</arg></call>' }, { text: 'Read.' }];
            const { events } = await send(chat.id, { content: 'the rules?' });
            expect(state.chatCalls[0].tools).toBeUndefined();
            expect(state.chatCalls[0].messages[0].content).toContain('FUNCTIONS\nYou can call the functions listed below.');
            expect(events.at(-1).reply.steps.map((step) => step.tool)).toEqual(['Skill file']);

            // With too little room it is sent its skills in full instead, as before.
            setWordRoom(100000);
            state.chatCalls.length = 0;
            await send(chat.id, { content: 'and now?' });
            expect(state.chatCalls[0].messages[0].content).not.toContain('FUNCTIONS\n');
            state.noTools = false;
            setWordRoom(null);

            // One that lists functions and then refuses a request with them.
            const other = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'hairline-hairline-create'] });
            state.chatCalls.length = 0;
            state.chatErrors = ['registry.ollama.ai/library/tiny does not support tools'];
            const refused = await send(other.id, { content: 'hello' });
            expect(refused.events.at(-1).reply.errorCode || null).toBe(null);
            expect(state.chatCalls).toHaveLength(2);
            expect(state.chatCalls[0].tools.length).toBeGreaterThan(0);
            expect(state.chatCalls[1].tools).toBeUndefined();
            expect(state.chatCalls[1].messages[0].content).toContain('FUNCTIONS\n');
            forgetWordy();
        });

        test('tool calls written at the end of a reply are found, and anything else is left alone', () => {
            const call = '{"name": "web_search", "arguments": {"query": "a {b} \\"c\\""}}';
            const found = { function: { name: 'web_search', arguments: { query: 'a {b} "c"' } } };
            expect(writtenToolCalls(call)).toEqual({ calls: [found], text: '' });
            expect(writtenToolCalls(`<tool_call>\n${call}\n</tool_call>`)).toEqual({ calls: [found], text: '' });
            expect(writtenToolCalls(`\`\`\`json\n[${call},\n{"name":"web_fetch","parameters":{"url":"https://a.example"}}]\n\`\`\``).calls).toHaveLength(2);
            expect(writtenToolCalls(`I will search first.\n\n${call}\n${call}`)).toEqual({ calls: [found, found], text: 'I will search first.' });
            expect(writtenToolCalls(`${call}\nThen I will answer.`).calls).toEqual([]);
            expect(writtenToolCalls('{"name": "delete_everything", "arguments": {}}').calls).toEqual([]);
            expect(writtenToolCalls('{"name": "web_search", "arguments": {"query": "cut off').calls).toEqual([]);
            expect(writtenToolCalls('Here is the duck.')).toEqual({ calls: [], text: 'Here is the duck.' });
        });

        test('will not read a page on a private network', async () => {
            await withKey(async () => {
                state.toolPlan = [[['web_fetch', { url: 'https://intranet.example/admin' }]]];
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                const { events: list } = await send(chat.id, { content: 'read the intranet' });
                expect(state.fetches).toEqual([]);
                expect(state.chatCalls[1].messages.find((message) => message.role === 'tool').content).toBe(`Error: This address cannot be loaded.
${NOTHING_CAME}`);
                expect(list.find((event) => event.type === 'toolFailed').failed).toBe('blocked');
            });
        });

        test('a model opens only the component page it needs, the page is gone after that reply, and nothing nudges it to draw', async () => {
            const page = (name) => COMPONENT_PAGES.find((one) => one.name === name).text;
            const pageText = (request) => COMPONENT_PAGES.filter((one) => JSON.stringify(request.messages).includes(JSON.stringify(one.text).slice(1, -1))).map((one) => one.name);
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.toolsSeen = [];
            state.toolPlan = [[['open_component', { component: 'Flow, badge' }]]];
            state.chatReply = 'Here is the diagram.';
            const { events: list } = await send(chat.id, { content: 'draw the steps' });

            // Only the index is sent; no page is in the request until the model asks for one.
            expect(state.guidesSeen).toBeGreaterThan(0);
            expect(state.chatCalls[0].messages.map((message) => message.role)).toEqual(['user']);
            expect(pageText(state.chatCalls[0])).toEqual([]);
            const opener = state.toolsSeen[0].find((tool) => tool.function.name === 'open_component');
            expect(opener.function.description).toMatch(/every attribute it takes, every value, and what each does on screen/);
            // A model is told the function is for reading: some took a page for the drawing itself and said they could not draw.
            expect(opener.function.description).toMatch(/only returns the page and draws nothing: a component is drawn by writing its tags in your reply, inside a ```component fence\.$/);
            // The two it asked for come back together, and only those two.
            expect(state.chatCalls[1].messages.at(-1).role).toBe('tool');
            expect(unreminded(state.chatCalls[1].messages.at(-1).content)).toBe(`${page('Flow')}\n\n${page('Badge')}`);
            expect(pageText(state.chatCalls[1])).toEqual(['Badge', 'Flow']);
            expect(list.find((event) => event.type === 'tool')).toMatchObject({ tool: 'Component', input: 'Flow, Badge' });

            // The next message starts clean: the pages are not carried along, and the function is still there.
            state.chatCalls.length = 0;
            state.toolsSeen = [];
            state.toolPlan = [[['Card', {}], ['open_component', { component: 'Chip' }]]];
            const { events: more } = await send(chat.id, { content: 'and a panel' });
            expect(pageText(state.chatCalls[0])).toEqual([]);
            expect(state.chatCalls[0].messages.some((message) => message.role === 'system')).toBe(false);
            expect(state.toolsSeen[0].some((tool) => tool.function.name === 'open_component')).toBe(true);
            // A component called by its own name is opened all the same; a name that is no component is answered plainly.
            const answers = state.chatCalls[1].messages.filter((message) => message.role === 'tool');
            expect(answers[0].content).toBe(page('Card'));
            expect(answers[1].content).toMatch(/^There is no component by that name\. The components are: Audio, Badge, /);
            expect(more.at(-1).reply.steps.map(({ tool, input, failed }) => ({ tool, input, failed: failed || null }))).toEqual([{ tool: 'Component', input: 'Card', failed: null }, { tool: 'Component', input: 'Chip', failed: 'failed' }]);

            // However many replies go by without a component, nothing is added to suggest one.
            const quiet = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatCalls.length = 0;
            for (let turn = 0; turn < 6; turn++) await send(quiet.id, { content: `question ${turn}` });
            expect(state.chatCalls.every((call) => call.messages[0].role === 'user')).toBe(true);

            // A model that can use tools is never sent the compact page of values: it opens the page it needs.
            expect(state.valuesSeen).toBe(0);

            // A model that cannot use tools cannot open a page, so after the index it is sent one compact page of the
            // values each attribute takes, built from the pages' own tables; never the pages themselves.
            expect(COMPONENT_VALUES_PAGE.startsWith('COMPONENT VALUES\n')).toBe(true);
            expect(COMPONENT_VALUES_PAGE).toMatch(/\n- Badge: color = default, primary, secondary, tertiary, success, warning, error/);
            expect(COMPONENT_VALUES_PAGE.length).toBeLessThan(6000);
            setWordRoom(Infinity);
            state.noTools = true;
            state.chatCalls.length = 0;
            const before = state.guidesSeen;
            const plain = await newChat({ model: 'qwen2.5-coder:7b' });
            await send(plain.id, { content: 'hello' });
            expect(state.guidesSeen).toBe(before + 1);
            expect(state.valuesSeen).toBe(1);
            expect(pageText(state.chatCalls[0])).toEqual([]);
            expect(state.chatCalls[0].messages.map((message) => message.role)).toEqual(['user']);
            state.noTools = false;
            state.toolsSeen = [];
            const bare = await newChat({ model: 'qwen2.5-coder:7b', skills: [] });
            await send(bare.id, { content: 'hello' });
            expect(state.toolsSeen[0].some((tool) => tool.function.name === 'open_component')).toBe(false);
        });

        test('the skill library is whole: every skill has a name, a description, a known project and a licence that allows it', async () => {
            const { skills, sources, maxSkills } = (await get('/skills')).data;
            expect(skills.length).toBeGreaterThan(250);
            expect(new Set(skills.map((skill) => skill.id)).size).toBe(skills.length);
            for (const skill of SKILLS) {
                expect(skill.id).toMatch(/^[a-z0-9-]{1,60}$/);
                expect(skill.name.length).toBeGreaterThan(1);
                expect(SKILL_SOURCES[skill.source]).toBeTruthy();
                if (skill.source === 'mollama') continue;
                expect(skill.description.length).toBeGreaterThan(10);
                expect(skill.credit).toMatch(/\((MIT|Apache-2\.0|MIT, Apache-2\.0)\)$/);
                expect(skill.text.startsWith(`SKILL: ${skill.name}`)).toBe(true);
            }
            // Mollama's own skills: the one that draws its viewers and the map of what each skill is for, then the Arena
            // Master skill the Arena's master model reads.
            expect(skills.filter((skill) => skill.source === 'mollama').map((skill) => skill.id)).toEqual(['components', 'skill-map', 'mollama-arena-master']);
            expect(sources.map((source) => source.id)).toEqual(['mollama', 'anthropic', 'engineering', 'marketing', 'medical', 'dex', 'search', 'last30days', 'anatomy', 'hairline', 'taste', 'richmd', 'explainer', 'cadsmith', 'caveman']);
            expect(sources.reduce((sum, source) => sum + source.count, 0)).toBe(skills.length);
            expect(skills.every((skill) => skill.tokens > 0)).toBe(true);

            // Nothing of Mollama's own is put in front of a library skill: its text is its name and the author's page.
            for (const skill of SKILLS.filter((one) => one.source !== 'mollama')) {
                expect(skill.text.startsWith(`SKILL: ${skill.name}\n\n`)).toBe(true);
                expect(skill.text).not.toMatch(/written for an agent that can run commands|Never pretend to have run a command/);
            }

            // What a skill still lacks is said only where it is true: a line that installs the skill is not a command to
            // run, a skill whose files and functions are here lacks nothing, and one without them says so.
            const lacks = (id) => skills.find((skill) => skill.id === id).needs;
            expect(lacks('medical-board-exam-prep')).toEqual([]);
            expect(lacks('anthropic-claude-api')).not.toContain('commands');
            expect(lacks('hairline-hairline-create')).toEqual([]);
            expect(lacks('anatomy-anatomy')).toEqual(['commands']);
            expect(lacks('anthropic-docx')).toEqual(['commands']);
            expect(skills.filter((skill) => skill.source === 'medical' && skill.needs.includes('commands'))).toEqual([]);

            // Every skill says what running it on a person's own computer takes, read from its own page: where it comes
            // from, its author's install line, the programs its commands call, and whether it runs commands at all.
            const setupOf = async (id) => (await get(`/skills/${id}`)).data.skill.setup;
            expect(await setupOf('anthropic-xlsx')).toMatchObject({ repos: ['anthropics/skills'], runs: true, programs: expect.arrayContaining(['python', 'libreoffice']) });
            expect((await setupOf('anthropic-pdf')).libraries).toEqual(expect.arrayContaining(['pdf2image']));
            const prep = await setupOf('medical-board-exam-prep');
            expect(prep).toMatchObject({ runs: false, install: ['npx skills add Open-Medica/open-medical-skills --skill board-exam-prep'], libraries: [] });
            // The install line needs Node; it is not counted as a command the skill runs.
            expect(prep.programs).toEqual(['node']);
            for (const skill of SKILLS.filter((one) => one.source !== 'mollama')) expect((await setupOf(skill.id)).repos.length).toBeGreaterThan(0);

            // A chat holds only a few skills at once.
            expect(maxSkills).toBe(MAX_CHAT_SKILLS);
            const many = SKILLS.filter((skill) => skill.source === 'engineering').slice(0, MAX_CHAT_SKILLS + 4).map((skill) => skill.id);
            const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: many });
            expect(chat.skills).toHaveLength(MAX_CHAT_SKILLS);
        });

        test('a person adds a skill by its address, reads it, uses it in a chat and removes it; nobody else can', async () => {
            const any = { validateStatus: () => true };
            const asked = [];
            const file = (text) => ({ status: 200, headers: { 'content-type': 'text/plain' }, stream: Readable.from([Buffer.from(text)]) });
            const pages = {
                'https://raw.githubusercontent.com/someone/skills/main/skills/plain-talk/SKILL.md': '---\nname: plain-talk\ndescription: >\n  Answers in short plain sentences,\n  one idea at a time.\n---\n\n# Plain talk\n\nUse short sentences. One idea in each.',
                'https://raw.githubusercontent.com/someone/skills/main/web/SKILL.md': '<!DOCTYPE html><html><body>Not a skill</body></html>',
                'https://raw.githubusercontent.com/someone/skills/main/big/SKILL.md': `---\nname: big\ndescription: Too big\n---\n${'x'.repeat(130 * 1024)}`
            };
            const transportBefore = setRemoteTransport({
                lookup: async (host) => [{ address: host === 'intranet.example' ? '10.0.0.5' : '93.184.216.34', family: 4 }],
                request: async (url) => {
                    asked.push(url.href);
                    return pages[url.href] ? file(pages[url.href]) : { status: 404, headers: {}, stream: Readable.from([]) };
                }
            });
            try {
                await testStartup.loginAsUser('user');
                const address = 'https://github.com/someone/skills/tree/main/skills/plain-talk';
                const added = await client.post('/api/v1/skills', { address }, any);
                expect(added.status).toBe(201);
                expect(asked).toEqual(['https://raw.githubusercontent.com/someone/skills/main/skills/plain-talk/SKILL.md']);
                const skill = added.data.skill;
                expect(skill).toMatchObject({ name: 'Plain talk', description: 'Answers in short plain sentences, one idea at a time.', source: 'mine', credit: address, needs: [] });
                expect(skill.id).toMatch(/^mine-[0-9a-f]{24}$/);
                expect(skill.text).toBeUndefined();

                const listed = (await get('/skills')).data;
                expect(listed.skills.find((one) => one.id === skill.id)).toMatchObject({ name: 'Plain talk', source: 'mine' });
                expect(listed.sources.find((source) => source.id === 'mine')).toMatchObject({ name: 'My skills', count: 1 });
                const read = (await get(`/skills/${skill.id}`)).data.skill;
                expect(read.text).toBe('SKILL: Plain talk\n\n# Plain talk\n\nUse short sentences. One idea in each.');

                // Adding the same address again reads it afresh; it does not make a second copy.
                pages['https://raw.githubusercontent.com/someone/skills/main/skills/plain-talk/SKILL.md'] += '\nNo filler words.';
                const again = await client.post('/api/v1/skills', { address }, any);
                expect(again.status).toBe(200);
                expect(again.data.skill.id).toBe(skill.id);
                expect((await get(`/skills/${skill.id}`)).data.skill.text).toMatch(/No filler words\.$/);

                const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: [skill.id] });
                expect(chat.skills).toEqual([skill.id]);
                await send(chat.id, { content: 'hello' });
                expect(state.chatCalls.at(-1).tools.find((tool) => tool.function.name === 'open_skill').function.description).toContain('- Plain talk: Answers in short plain sentences, one idea at a time.');
                setWordRoom(Infinity);
                state.noTools = true;
                const plainChat = await newChat({ model: 'qwen2.5-coder:7b', skills: [skill.id] });
                await send(plainChat.id, { content: 'hello' });
                state.noTools = false;
                expect(state.chatCalls.at(-1).messages[0].content).toContain('SKILL: Plain talk\n\n# Plain talk');

                // What is not a skill file, too large, missing, or not a public secure address is refused.
                expect((await client.post('/api/v1/skills', { address: 'https://github.com/someone/skills/tree/main/web' }, any)).status).toBe(422);
                expect((await client.post('/api/v1/skills', { address: 'https://github.com/someone/skills/tree/main/big' }, any)).status).toBe(422);
                expect((await client.post('/api/v1/skills', { address: 'https://github.com/someone/skills/tree/main/gone' }, any)).status).toBe(404);
                expect((await client.post('/api/v1/skills', { address: 'https://intranet.example/SKILL.md' }, any)).status).toBe(400);
                expect((await client.post('/api/v1/skills', { address: 'http://example.com/SKILL.md' }, any)).status).toBe(400);
                expect((await get('/skills')).data.skills.filter((one) => one.source === 'mine')).toHaveLength(1);

                // It belongs to the person who added it.
                await testStartup.loginAsUser('creator');
                expect((await get('/skills')).data.skills.some((one) => one.id === skill.id)).toBe(false);
                expect((await client.get(`/api/v1/skills/${skill.id}`, any)).status).toBe(404);
                expect((await client.delete(`/api/v1/skills/${skill.id}`, any)).status).toBe(404);
                const theirs = await newChat({ model: 'qwen2.5-coder:7b', skills: [skill.id] });
                expect(theirs.skills).toEqual([]);

                await testStartup.loginAsUser('user');
                expect((await client.delete(`/api/v1/skills/${skill.id}`, any)).status).toBe(200);
                expect((await get('/skills')).data.skills.some((one) => one.id === skill.id)).toBe(false);
                state.chatCalls.length = 0;
                await send(chat.id, { content: 'hello again' });
                expect(state.chatCalls.at(-1).messages.some((message) => message.role === 'system' && message.content.includes('Plain talk'))).toBe(false);
            } finally {
                setRemoteTransport(transportBefore);
                await Skill.deleteMany({});
            }
        });

        test('nothing of Mollama\'s own is sent or listed, and the skills suggested for small models are short and need nothing extra', async () => {
            const listed = (await get('/skills')).data;
            const { skills } = listed;
            expect(listed.always).toBeUndefined();
            for (const gone of ['base-assistant', 'base-tools', 'base-search-plan', 'base-search-results']) {
                expect((await client.get(`/api/v1/skills/${gone}`, { validateStatus: () => true })).status).toBe(404);
            }
            for (const gone of ['assistant.md', 'search.md', 'tools.md', 'skills', 'components']) {
                expect(fs.existsSync(new URL(`../../server/instructions/${gone}`, import.meta.url))).toBe(false);
            }
            // Mollama's own two skills are in the library like every other, beside the Arena Master skill the Arena's master
            // model reads. The component pages beside the Components page are opened as components, not as files of a
            // skill, and no page is taken for a skill of its own.
            expect(SKILLS.filter((skill) => skill.source === 'mollama').map((skill) => [skill.id, skill.files.length])).toEqual([['components', 0], ['skill-map', 6], ['mollama-arena-master', 0]]);
            expect(COMPONENT_PAGES.map((page) => page.name)).toEqual(expect.arrayContaining(['Audio', 'Frame', 'Video']));
            expect(COMPONENT_PAGES.map((page) => page.name)).not.toContain('components');
            expect(SKILLS.map((skill) => skill.id)).not.toEqual(expect.arrayContaining(['Frame']));
            // A chat with every skill off is sent nothing but the date; with no instructions of its own it has no other system text.
            state.toolsSeen = [];
            const bare = await newChat({ model: 'qwen2.5-coder:7b', skills: [], tools: [] });
            await send(bare.id, { content: 'hello' });
            expect(state.chatCalls.at(-1).messages.map((message) => message.role)).toEqual(['user']);
            expect(state.toolsSeen.at(-1).map((tool) => tool.function.name)).toEqual(['find_skill', 'ask_user', 'save_note', 'compress_context', 'list_my_files', 'read_my_file', 'save_to_files', 'date_time', 'calculator', 'read_web_page']);

            const suggested = skills.filter((skill) => skill.suggested);
            expect(suggested.map((skill) => skill.id).sort()).toEqual([...SUGGESTED_SKILLS].sort());
            for (const skill of suggested) {
                expect(skill.needs).toEqual([]);
                expect(skill.tokens).toBeLessThan(1600);
            }
            const whole = (await get('/skills/engineering-grilling')).data.skill;
            expect(whole.text.startsWith('SKILL: Grilling')).toBe(true);
            expect((await client.get('/api/v1/skills/no-such-skill', { validateStatus: () => true })).status).toBe(404);
        });

        test('skills are listed, and a chat sends only the ones it has turned on', async () => {
            expect((await get('/skills')).data.webSearch).toBe(false);
            const listed = (await get('/skills')).data.skills;
            expect(listed.map((skill) => skill.id)).toEqual(SKILLS.map((skill) => skill.id));
            expect(listed.find((skill) => skill.id === 'components')).toMatchObject({ default: true });
            expect(listed.filter((skill) => skill.default).map((skill) => [skill.id, skill.default])).toEqual([['components', true], ['skill-map', true], ['richmd-rich-md-first', 'tools'], ['explainer-visual-explainer', 'tools']]);
            expect(listed.find((skill) => skill.id === 'marketing-copywriting')).toMatchObject({ name: 'Copywriting', source: 'marketing', credit: 'coreyhaines31/marketingskills (MIT)', default: false });
            expect(listed[0].text).toBeUndefined();

            // A model that cannot use tools is sent each skill in full.
            setWordRoom(Infinity);
            state.noTools = true;
            const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['marketing-copywriting', 'not-a-skill'] });
            expect(chat.skills).toEqual(['marketing-copywriting']);
            await send(chat.id, { content: 'hello' });
            state.noTools = false;
            expect(state.chatCalls[0].tools).toBeUndefined();
            const system = state.chatCalls[0].messages[0].content;
            expect(system).toContain(SKILLS.find((skill) => skill.id === 'marketing-copywriting').text);
            expect(system).toContain('SKILL: Copywriting');
            expect(system).not.toContain('HOW TO DRAW');

            const none = (await client.patch(`/api/v1/chats/${chat.id}`, { skills: [] })).data.chat;
            expect(none.skills).toEqual([]);
            const back = (await client.patch(`/api/v1/chats/${chat.id}`, { skills: null })).data.chat;
            expect(back.skills).toEqual(['components', 'skill-map', 'richmd-rich-md-first', 'explainer-visual-explainer']);
            expect((await client.patch(`/api/v1/chats/${chat.id}`, { skills: ['Bad Id'] })).status).toBe(400);
        });

        describe('Search before sending', () => {
            // A stand-in embedding model: words hashed into 4,096 places, so texts sharing words are close in meaning, and a
            // few words count as the same meaning (outreach, prospect and email; deck and slides) as a real model would.
            const SAME = { outreach: 'email', prospect: 'email', prospects: 'email', cold: 'email', deck: 'slides', presentation: 'slides', headline: 'copy', sells: 'copy' };
            const standIn = async (texts) => texts.map((text) => {
                const vector = new Array(4096).fill(0);
                for (const raw of String(text).toLowerCase().match(/[a-z]{3,}/g) || []) {
                    const word = Object.hasOwn(SAME, raw) ? SAME[raw] : raw;
                    let hash = 0;
                    for (const letter of word) hash = (hash * 31 + letter.charCodeAt(0)) % 4096;
                    vector[hash] += 1;
                }
                const size = Math.hypot(...vector) || 1;
                return vector.map((value) => value / size);
            });
            const pick = (...ids) => ids.map((id) => SKILLS.find((skill) => skill.id === id));
            // The whole library is indexed, as on a running server, so each request has the library's middle to stand out from.
            const indexLibrary = async () => {
                setSkillSearch({ on: true, embed: standIn });
                await indexSkills();
            };
            beforeAll(indexLibrary);
            beforeEach(() => setSkillSearch({ on: true }));
            afterAll(() => setSkillSearch({ on: false, embed: null }));

            test('finds skills by words and meaning together, says which really match, and falls back to words alone', async () => {
                const skills = pick('marketing-cold-email', 'anthropic-pptx', 'marketing-copywriting', 'engineering-grilling');
                const outreach = await searchSkills(skills, 'help me with outreach to new prospects');
                expect(outreach[0]).toMatchObject({ skill: { id: 'marketing-cold-email' }, matches: true });
                expect(outreach[0].lift).toBeGreaterThanOrEqual(SEARCH_RULES.lift);
                // Small talk matches nothing, so nothing is pushed at a model for a greeting.
                expect((await searchSkills(skills, 'hello there')).filter((hit) => hit.matches)).toEqual([]);
                // With the embedding model failing, the words alone still rank, so skills always work.
                setSkillSearch({ embed: async () => { throw new Error('no model'); } });
                const words = await searchSkills(skills, 'write a cold email');
                expect(words[0].skill.id).toBe('marketing-cold-email');
            });

            test('a reranker puts the top skills in order, without changing which match, and its failure leaves the order as it was', async () => {
                const skills = pick('marketing-cold-email', 'anthropic-pptx', 'marketing-copywriting', 'engineering-grilling');
                const plain = await searchSkills(skills, 'help me with outreach to new prospects', { limit: 4 });
                const seen = [];
                setSkillRerank(async (request, texts) => {
                    seen.push({ request, texts });
                    return texts.map((text) => (text.startsWith('Grilling:') ? 10 : 0));
                });
                try {
                    const ordered = await searchSkills(skills, 'help me with outreach to new prospects', { limit: 4 });
                    expect(ordered[0].skill.id).toBe('engineering-grilling');
                    expect(seen[0].request).toBe('help me with outreach to new prospects');
                    expect(seen[0].texts.find((text) => text.startsWith('Cold Email:'))).toContain(SKILLS.find((skill) => skill.id === 'marketing-cold-email').description);
                    // Which skills match is the search's own call.
                    expect(Object.fromEntries(ordered.map((hit) => [hit.skill.id, hit.matches]))).toEqual(Object.fromEntries(plain.map((hit) => [hit.skill.id, hit.matches])));
                    setSkillRerank(async () => { throw new Error('no reranker'); });
                    expect((await searchSkills(skills, 'help me with outreach to new prospects', { limit: 4 })).map((hit) => hit.skill.id)).toEqual(plain.map((hit) => hit.skill.id));
                } finally {
                    setSkillRerank(null);
                }
            });

            test('the library is indexed once into a file the server reads, and a changed piece waits for the next index', async () => {
                const { default: fs } = await import('node:fs');
                const { default: os } = await import('node:os');
                const { default: path } = await import('node:path');
                const file = path.join(os.tmpdir(), `skill-index-${Date.now()}.bin`);
                const skills = pick('marketing-cold-email', 'marketing-copywriting');
                setSkillSearch({ embed: standIn });
                const written = await writeSkillIndex(file, skills);
                const size = (await standIn(['x']))[0].length;
                // Packed, 4 bytes a number, after one line naming the model and the pieces.
                expect(fs.statSync(file).size).toBe(written.bytes);
                expect(written.bytes).toBeGreaterThan(written.pieces * size * 4);
                expect(written.bytes).toBeLessThan(written.pieces * size * 4 + written.pieces * 50 + 200);

                // A server starting (nothing held) reads the numbers and works out only each request's own.
                let made = 0;
                setSkillSearch({ embed: async (texts) => { made += texts.length; return standIn(texts); } });
                expect(loadSkillIndex(file, skills)).toMatchObject({ ready: true, pieces: written.pieces, done: written.pieces });
                await searchSkills(skills, 'help me with outreach to new prospects');
                expect(made).toBe(1);
                // Until enough of the library is indexed there is no middle to judge meaning by, so words alone decide.
                expect((await searchSkills(skills, 'help me with outreach to new prospects')).filter((hit) => hit.matches)).toEqual([]);

                // A skill whose text changed has no numbers for that piece until the index is made again.
                const changed = { ...skills[0], description: `${skills[0].description} Changed.` };
                expect(loadSkillIndex(file, [changed, skills[1]]).done).toBe(written.pieces - 1);
                // A file made with another model is not read.
                fs.writeFileSync(file, Buffer.concat([Buffer.from(`${JSON.stringify({ model: 'other', size, hashes: [] })}\n`)]));
                setSkillSearch({ embed: standIn });
                expect(loadSkillIndex(file, skills)).toMatchObject({ ready: false });
                fs.rmSync(file, { force: true });
                await indexLibrary();
                expect(skillSearchState()).toMatchObject({ on: true, model: SEARCH_MODEL, ready: true });
            });

            test('the committed index file covers every piece of the library (after changing a skill, run npm run index-skills)', async () => {
                setSkillSearch({ embed: standIn });
                const state = loadSkillIndex();
                expect(state).toMatchObject({ ready: true });
                expect(state.done).toBe(state.pieces);
                await indexLibrary();
            });

            test('a model that can use tools is told which of the chat\'s skills match the request; small talk opens none', async () => {
                const opener = (request) => request.tools.find((tool) => tool.function.name === 'open_skill').function;
                const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['marketing-copywriting', 'engineering-grilling'] });
                await send(chat.id, { content: 'rewrite my headline copy so it sells' });
                expect(opener(state.chatCalls[0]).description).toMatch(/These match this request, so open them before you answer: Copywriting\. Open any other only if the request needs it\./);
                expect(opener(state.chatCalls[0]).description).not.toMatch(/weigh every skill/);
                // Every skill that is on can still be opened.
                expect([...opener(state.chatCalls[0]).parameters.properties.skill.enum].sort()).toEqual(['Copywriting', 'Grilling']);

                state.chatCalls.length = 0;
                await send(chat.id, { content: 'hello' });
                expect(opener(state.chatCalls[0]).description).toMatch(/None of them matches this request, so answer without opening one unless the request clearly calls for it\./);

                // With search off, the list is as it was.
                setSkillSearch({ on: false });
                state.chatCalls.length = 0;
                await send(chat.id, { content: 'rewrite my headline copy so it sells' });
                expect(opener(state.chatCalls[0]).description).toMatch(/weigh every skill on it against the request/);
            });

            test('find_skill searches the library by meaning, and a model that cannot use tools gets only the matching skills in full', async () => {
                const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['engineering-grilling'] });
                state.toolPlan = [[['find_skill', { query: 'outreach to prospects' }]]];
                await send(chat.id, { content: 'I need to contact new prospects' });
                const found = state.chatCalls[1].messages.at(-1).content;
                // Cold Email shares few words with the query, so only meaning brings it up.
                expect(found).toMatch(/^- Cold Email /m);

                setWordRoom(Infinity);
                state.noTools = true;
                state.chatCalls.length = 0;
                const plain = await newChat({ model: 'qwen2.5-coder:7b', skills: ['marketing-copywriting', 'engineering-grilling'] });
                await send(plain.id, { content: 'rewrite my headline copy so it sells' });
                state.noTools = false;
                setWordRoom();
                const system = state.chatCalls[0].messages[0].content;
                expect(system).toContain(SKILLS.find((skill) => skill.id === 'marketing-copywriting').text);
                expect(system).not.toContain(SKILLS.find((skill) => skill.id === 'engineering-grilling').text);
                expect(system).toContain('Also turned on, but not needed for this request: Grilling.');
            });

            test('each request is routed: a plain one is sent only the opening lines and the functions that serve words, the rest go the full way', async () => {
                const size = (await requestNumbers('hello')).length;
                const gate = (bias) => setRouteGate({ weights: new Array(size).fill(0), bias, threshold: 0.5, sureThreshold: 0.7 });
                try {
                    gate(-5);
                    const mapsAtStart = state.mapsSeen || 0;
                    const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                    state.chatCalls.length = 0;
                    state.toolsSeen = [];
                    state.replyPlan = ['Rain falls when droplets in a cloud grow heavy enough.'];
                    const plain = await send(chat.id, { content: 'why does it rain?' });
                    const system = state.chatCalls.find((call) => call.messages.at(-1).content === 'why does it rain?').messages[0].content;
                    expect(system).toMatch(/^Fit the person: their words/);
                    expect(system).toContain('A request that names nothing to work on: one short question.');
                    expect(system).not.toContain('| Need | Skill | Done by |');
                    expect(system).not.toContain(SKILLS.find((skill) => skill.id === 'components').text.slice(0, 200));
                    expect(state.mapsSeen || 0).toBe(mapsAtStart);
                    const offered = (state.toolsSeen[0] || []).map((tool) => tool.function.name);
                    // Only the functions the request shows a need for: none for a question about rain.
                    for (const name of ['open_component', 'open_skill', 'find_skill', 'ask_user', 'compress_context', 'calculator', 'date_time', 'save_note']) expect(offered || []).not.toContain(name);
                    expect(plain.events.at(-1).reply.stats.route).toBe('plain');

                    // A table asked for goes the full way whatever the gate says, and so does the next message that carries it on.
                    state.chatCalls.length = 0;
                    state.toolsSeen = [];
                    const mapsBefore = state.mapsSeen || 0;
                    state.replyPlan = ['Here is the table.'];
                    const table = await send(chat.id, { content: 'put the rainiest months in a table' });
                    // The whole skill map goes the full way, and it holds no button example to copy.
                    expect(state.mapsSeen || 0).toBeGreaterThan(mapsBefore);
                    expect(SKILL_MAP).toContain('| Need | Skill | Done by |');
                    expect(SKILL_MAP).not.toContain('Show the wiring');
                    expect(state.toolsSeen[0].map((tool) => tool.function.name)).toContain('open_component');
                    expect(table.events.at(-1).reply.stats.route).toBe('full');

                    // A sure gate sends a plain-looking request the full way; a model that does worse with Mollama needs it surer.
                    gate(5);
                    const other = await newChat({ model: 'qwen2.5-coder:7b' });
                    state.replyPlan = ['Sure.'];
                    expect((await send(other.id, { content: 'how do volcanoes form' })).events.at(-1).reply.stats.route).toBe('full');
                } finally {
                    setRouteGate(null);
                    state.replyPlan = [];
                }
            });

            test('a reply that never opened a skill the request fits very strongly is sent back once to open it', async () => {
                const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['marketing-cold-email', 'engineering-grilling'] });
                state.chatCalls.length = 0;
                state.replyPlan = ['Hi, I would like to tell you about our product.', 'Hi Sam, a short note about your analytics.'];
                const sent = await send(chat.id, { content: 'Write a cold email to a CTO introducing our analytics product, as cold outreach to a prospect.' });
                expect(state.chatCalls).toHaveLength(2);
                expect(state.chatCalls[1].messages.at(-1).content).toMatch(/^The Cold Email skill is on and fits this request/);
                expect(sent.events.at(-1).reply.content).toBe('Hi Sam, a short note about your analytics.');
                // Small talk fits no skill, so nothing is sent back.
                state.chatCalls.length = 0;
                state.replyPlan = ['Hello!'];
                await send(chat.id, { content: 'hi there' });
                expect(state.chatCalls).toHaveLength(1);
                state.replyPlan = [];
            });

            test('a long chat\'s folded messages are searched: what bears on a request goes with the memory word for word, and find_earlier reads them', async () => {
                const topics = ['weather', 'music', 'sport', 'travel', 'cooking'];
                const earlier = Array.from({ length: 20 }, (_, n) => ({
                    role: n % 2 === 0 ? 'user' : 'assistant',
                    content: n === 6 ? 'The kitchen is 3.4 m by 2.8 m and the budget is 14500 euros.' : `Number ${n}: a few words about ${topics[n % 5]}, nothing else.`,
                    model: 'qwen2.5-coder:7b'
                }));
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                await Chat.updateOne({ _id: chat.id }, { $set: { messages: earlier, memory: '- The user is redoing a kitchen.', memoryThrough: 18 } });

                // The folded messages' numbers are worked out after a reply and kept on the chat, one byte a number, never
                // loaded with it.
                await indexEarlier(chat.id);
                const held = await Chat.findById(chat.id).select('recall');
                expect(held.recall).toHaveLength(18);
                expect(held.recall[0].numbers.length).toBe((await standIn(['x']))[0].length);
                expect((await Chat.findById(chat.id)).recall).toBeUndefined();

                state.chatCalls.length = 0;
                await send(chat.id, { content: 'What was the kitchen budget in euros?' });
                const system = state.chatCalls[0].messages[0].content;
                expect(system).toContain('Memory of the earlier part of this conversation (those messages are not repeated below):\n- The user is redoing a kitchen.\n\nPassages from those earlier messages that bear on the newest message, word for word:\n[Message 7, from the user]\nThe kitchen is 3.4 m by 2.8 m and the budget is 14500 euros.');
                expect(system).not.toContain('Number 2:');
                const finder = state.chatCalls[0].tools.find((tool) => tool.function.name === 'find_earlier');
                expect(finder.function.description).toContain('Messages 1 to 18 are folded into the memory');
                // Small talk brings nothing back.
                state.chatCalls.length = 0;
                await send(chat.id, { content: 'hello' });
                expect(state.chatCalls[0].messages[0].content).not.toContain('Passages from those earlier messages');

                // A model can look itself: passages by their message number, a whole message, and only folded ones.
                state.chatCalls.length = 0;
                state.toolPlan = [[['find_earlier', { query: 'the kitchen budget in euros' }]], [['find_earlier', { message: 7 }]], [['find_earlier', { message: 19 }]]];
                const { events } = await send(chat.id, { content: 'what did I say earlier?' });
                expect(events.filter((event) => event.type === 'tool').map((event) => event.tool)).toEqual(['Earlier messages', 'Earlier messages', 'Earlier messages']);
                expect(state.chatCalls[1].messages.at(-1).content).toMatch(/^\[Message 7, from the user\]\nThe kitchen is 3\.4 m by 2\.8 m/);
                expect(state.chatCalls[2].messages.at(-1).content).toBe('[Message 7, from the user]\nThe kitchen is 3.4 m by 2.8 m and the budget is 14500 euros.');
                expect(state.chatCalls[3].messages.at(-1).content).toMatch(/^Message 19 is not one of the folded messages \(1 to 18\)/);

                // With search off (SKILL_SEARCH=off) the chat is as it was: nothing sent ahead and no such function.
                setSkillSearch({ on: false });
                state.chatCalls.length = 0;
                await send(chat.id, { content: 'What was the kitchen budget in euros?' });
                expect(state.chatCalls[0].messages[0].content).not.toContain('Passages from those earlier messages');
                expect(state.chatCalls.flatMap((call) => call.tools || []).some((tool) => tool.function.name === 'find_earlier')).toBe(false);
                setSkillSearch({ on: true });

                // A chat with nothing folded has no such function.
                state.chatCalls.length = 0;
                await send((await newChat({ model: 'qwen2.5-coder:7b' })).id, { content: 'How big is the kitchen?' });
                expect(state.chatCalls.flatMap((call) => call.tools || []).some((tool) => tool.function.name === 'find_earlier')).toBe(false);
            });

            test('FilesystemOne folders are searched for credit once the person agrees, with a key of Mollama\'s own; a model asks first', async () => {
                const kept = { STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET };
                process.env.STRIPE_SECRET_KEY ||= 'sk_test_standin';
                process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_standin';
                const topics = ['weather', 'music', 'sport', 'travel', 'cooking', 'films', 'birds', 'trains'];
                const fs1 = { files: {}, changed: {}, calls: [], grants: [], removed: false };
                const at = (home) => {
                    fs1.files = {
                        [`${home}/Notes/garden.md`]: 'The soil pH in the back beds is 6.2 and the tomatoes are Black Krim.',
                        [`${home}/Notes/kitchen.md`]: 'The kitchen budget is 14500 euros.',
                        ...Object.fromEntries(topics.map((topic, n) => [`${home}/Notes/other-${n}.md`, `Number ${n}: a few words about ${topic}, nothing else.`]))
                    };
                };
                const fake = async (url, options = {}) => {
                    const address = new URL(url);
                    const method = options.method || 'GET';
                    const headers = options.headers || {};
                    fs1.calls.push({ path: address.pathname, method, key: headers['X-FSOne-Key'] || null, cookie: headers.Cookie || '' });
                    const keyed = headers['X-FSOne-Key'] === 'fso_testkey';
                    if (address.pathname === '/api/v1/integrations' && method === 'POST') return json(201, { success: true, integration: { id: 'int-1' } });
                    if (address.pathname === '/api/v1/integrations/int-1/inbound-key') return json(200, { success: true, inboundKey: 'fso_testkey' });
                    if (address.pathname === '/api/v1/integrations/int-1/grants') {
                        fs1.grants = JSON.parse(options.body).grants.map((grant) => grant.path);
                        return json(200, { success: true });
                    }
                    if (address.pathname === '/api/v1/integrations/int-1' && method === 'DELETE') {
                        fs1.removed = true;
                        return json(200, { success: true });
                    }
                    if (address.pathname === '/api/v1/integrations/external/list') {
                        if (!keyed) return json(401, { success: false });
                        const folder = address.searchParams.get('path');
                        const files = Object.entries(fs1.files).filter(([path]) => path.startsWith(`${folder}/`))
                            .map(([path, text]) => ({ fileName: path.split('/').pop(), filePath: path, fileType: 'text', size: text.length, updatedAt: fs1.changed[path] || '2026-11-28T00:00:00.000Z' }));
                        return json(200, { success: true, files, truncated: false });
                    }
                    if (address.pathname === '/api/v1/integrations/external/files') {
                        if (!keyed) return json(401, { success: false });
                        const path = address.searchParams.get('path');
                        return json(200, { success: true, file: { fileName: path.split('/').pop(), filePath: path, content: fs1.files[path], contentEncoding: 'utf-8' } });
                    }
                    if (address.pathname.endsWith('/directory/contents')) {
                        const folder = address.searchParams.get('filePath');
                        if (folder.endsWith('/Locked')) return json(404, { success: false, message: 'Directory not found or access denied' });
                        // An upload can leave an entry with no name; a FilesystemOne flow is a live text document.
                        const odd = fs1.odd && folder.endsWith('/Notes') ? [{ fileName: '', filePath: `${folder}/`, type: 'directory' }, { fileName: 'Locked', filePath: `${folder}/Locked`, type: 'directory' }, { fileName: 'plan.flow', filePath: `${folder}/plan.flow`, type: 'text', size: 0 }] : [];
                        if (odd.length > 0) return json(200, { success: true, contents: [...odd, ...Object.entries(fs1.files).filter(([path]) => path.slice(0, path.lastIndexOf('/')) === folder).map(([path, text]) => ({ fileName: path.split('/').pop(), filePath: path, type: 'text', size: text.length }))] });
                        return json(200, { success: true, contents: Object.entries(fs1.files).filter(([path]) => path.slice(0, path.lastIndexOf('/')) === folder).map(([path, text]) => ({ fileName: path.split('/').pop(), filePath: path, type: 'text', size: text.length })) });
                    }
                    return fakeFilesystemOne(url, options);
                };
                setFilesFetch(fake);
                try {
                    // Owners and admins only for now; anyone else is told it is not available.
                    expect((await get('/file-search')).data.search.on).toBe(false);
                    expect((await client.put('/api/v1/file-search', { folders: ['/Notes'] })).status).toBe(403);

                    await testStartup.loginAsUser('admin');
                    const owner = testStartup.admin.id;
                    await addCredit(owner, 1000, { about: 'File search test credit' });
                    // The estimate is read with the person's own session, before anything is set up on FilesystemOne.
                    const estimate = (await post('/file-search/estimate', { folders: ['/Notes'] })).data;
                    const folder = estimate.folders[0];
                    expect(folder).toMatch(/\/Notes$/);
                    at(folder.slice(0, -'/Notes'.length));
                    const counted = (await post('/file-search/estimate', { folders: ['/Notes'] })).data;
                    expect(counted.estimate).toMatchObject({ files: 10, pieces: 10 });
                    expect(counted.notice).toMatch(/^This costs credit: 10 files, under 1¢ to index; searching is free\. Folders on your own computer can be searched free through the Mollama desktop app instead\.$/);
                    expect(fs1.calls.some((call) => call.path.startsWith('/api/v1/integrations'))).toBe(false);
                    // A nameless entry and a folder inside that cannot be read are passed over; a flow is counted, as it is indexed.
                    fs1.odd = true;
                    expect((await post('/file-search/estimate', { folders: ['/Notes'] })).data.estimate).toMatchObject({ files: 11 });
                    fs1.odd = false;

                    // Agreed: an inbound-only integration is made with the person's session, its key kept sealed, and its
                    // grants set to the folder; the folder is read with the key alone.
                    const set = (await client.put('/api/v1/file-search', { folders: ['/Notes'] })).data.search;
                    expect(set).toMatchObject({ on: true, folders: [folder] });
                    expect(fs1.grants).toEqual([folder]);
                    await indexFiles(owner);
                    const shown = (await get('/file-search')).data.search;
                    expect(shown).toMatchObject({ state: 'ready', files: 10, pieces: 10, problem: null });
                    expect(fs1.calls.filter((call) => call.path.startsWith('/api/v1/integrations/external')).every((call) => call.key === 'fso_testkey' && !call.cookie)).toBe(true);
                    const record = await FileSearch.findOne({ owner }).select('+key');
                    expect(record.key).not.toContain('fso_testkey');
                    expect(record.owed).toBeGreaterThan(0);
                    expect((await IndexedFile.findOne({ owner, path: `${folder}/garden.md` })).pieces[0].numbers.length).toBe((await standIn(['x']))[0].length);

                    // What bears on a request goes with it, under each file's path; small talk brings nothing.
                    const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                    state.chatCalls.length = 0;
                    await send(chat.id, { content: 'What is the soil pH in the back beds?' });
                    const system = state.chatCalls[0].messages[0].content;
                    // Each passage comes after its file's path, and the model is asked to name it, before and after them.
                    expect(system).toContain(`Passages from the user's own files that bear on the newest message, word for word, each after the path of the file it comes from. When your reply uses one, say which file it is from by its path, for example: "Your file ${folder}/garden.md says …".\n\nFile: ${folder}/garden.md\nThe soil pH in the back beds is 6.2`);
                    expect(system).toContain('End of the passages. Name the file\'s path for each one you use.');
                    expect(system).not.toContain('Number 3:');
                    const names = state.chatCalls[0].tools.map((tool) => tool.function.name);
                    expect(names).toEqual(expect.arrayContaining(['find_in_my_files', 'index_my_folder']));
                    state.chatCalls.length = 0;
                    await send(chat.id, { content: 'hello' });
                    expect(state.chatCalls[0].messages[0].content).not.toContain('own files that bear');

                    // A model searches itself, and asks before indexing another folder, with the cost and the free choice.
                    setPermissionWait(60);
                    state.chatCalls.length = 0;
                    state.toolPlan = [[['find_in_my_files', { query: 'the soil back beds' }]], [['index_my_folder', { folder: '/Projects' }]]];
                    const { events } = await send(chat.id, { content: 'look in my notes' });
                    setPermissionWait(null);
                    expect(state.chatCalls[1].messages.at(-1).content).toMatch(new RegExp(`^File: ${folder}/garden\\.md\\nThe soil pH[^]*Name the file's path for each passage you use\\.`));
                    const asked = events.find((event) => event.type === 'permission');
                    expect(asked.asks).toMatch(/^index \/.*\/Projects in your FilesystemOne files so it can be searched\. This costs credit: 0 files, under 1¢ to index; searching is free\. Folders on your own computer can be searched free through the Mollama desktop app instead\.$/);
                    expect(fs1.grants).toEqual([folder]);

                    // A changed file is read again and a removed one forgotten when the folders are checked.
                    fs1.files[`${folder}/garden.md`] = 'The soil pH in the back beds is now 6.8.';
                    fs1.changed[`${folder}/garden.md`] = '2026-11-29T00:00:00.000Z';
                    delete fs1.files[`${folder}/kitchen.md`];
                    await post('/file-search/check', {});
                    await indexFiles(owner);
                    expect((await IndexedFile.findOne({ owner, path: `${folder}/garden.md` })).pieces[0].text).toBe('The soil pH in the back beds is now 6.8.');
                    expect(await IndexedFile.exists({ owner, path: `${folder}/kitchen.md` })).toBeNull();
                    expect((await get('/file-search')).data.search).toMatchObject({ files: 9, pieces: 9 });

                    // With too little credit nothing more is indexed, but searching is free and goes on.
                    const { balance } = await balanceOf(owner);
                    await charge(owner, balance - 10, { about: 'File search test: use up credit' });
                    expect((await client.put('/api/v1/file-search', { folders: ['/Notes'] })).status).toBe(402);
                    state.chatCalls.length = 0;
                    await send(chat.id, { content: 'What is the soil pH in the back beds?' });
                    expect(state.chatCalls[0].messages[0].content).toContain('own files that bear');
                    // A model asked to index another folder is told the credit is too low, even once the person allowed it.
                    state.chatCalls.length = 0;
                    state.toolPlan = [[['index_my_folder', { folder: '/Projects' }]]];
                    const lowTurn = send(chat.id, { content: 'index my projects folder' });
                    for (let tries = 0; tries < 200 && !waitingPermissions().some((waiting) => waiting.chatId === chat.id); tries += 1) await wait(25);
                    await post(`/chats/${chat.id}/permission`, { id: waitingPermissions().find((one) => one.chatId === chat.id).id, answer: 'once' });
                    await lowTurn;
                    expect(state.chatCalls[1].messages.at(-1).content).toMatch(/^\/.*\/Projects was not indexed: the user's credit is too low to index more\./);
                    expect(fs1.grants).toEqual([folder]);
                    state.toolPlan = [];

                    // Turning it off takes Mollama's integration away on FilesystemOne and forgets every piece.
                    await remove('/file-search');
                    expect(fs1.removed).toBe(true);
                    expect(await IndexedFile.countDocuments({ owner })).toBe(0);
                    expect(await FileSearch.exists({ owner })).toBeNull();
                } finally {
                    setPermissionWait(null);
                    setFilesFetch(fakeFilesystemOne);
                    for (const [name, value] of Object.entries(kept)) {
                        if (value === undefined) delete process.env[name];
                        else process.env[name] = value;
                    }
                }
            });

            test('a document too long to send whole is indexed: free on the person\'s own computer, on the server for credit once they agree', async () => {
                const kept = { STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET: process.env.STRIPE_WEBHOOK_SECRET };
                process.env.STRIPE_SECRET_KEY ||= 'sk_test_standin';
                process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_standin';
                const usual = state.contextLength;
                state.contextLength = 4096;
                const gateway = { isOnline: deviceGateway.isOnline, canEmbed: deviceGateway.canEmbed, embed: deviceGateway.embed };
                const filler = Array.from({ length: 24 }, (_, n) => `Section ${n}. ${'Ordinary wording about delivery and returns. '.repeat(12)}`);
                filler[17] = 'Section 17. The warranty lasts 27 months from the day of purchase.';
                const long = Buffer.from(filler.join('\n\n'));
                const attach = (chatId, name, index) => post(`/chats/${chatId}/attachments?name=${encodeURIComponent(name)}${index ? '&index=true' : ''}`, long, { headers: { 'Content-Type': 'application/octet-stream' } });
                try {
                    await testStartup.loginAsUser('admin');
                    const owner = testStartup.admin.id;
                    await addCredit(owner, 1000, { about: 'Document indexing test credit' });
                    const chat = await newChat({ model: 'qwen2.5-coder:7b' });

                    // No computer of theirs can index it, so the server would, for credit: they are asked first.
                    const asked = await attach(chat.id, 'warranty.txt', false);
                    expect(asked.status).toBe(409);
                    expect(asked.data).toMatchObject({ code: 'INDEX_NEEDS_AGREEMENT', estimate: { pieces: expect.any(Number) } });
                    expect(asked.data.message).toMatch(/costs credit: .*With the Mollama desktop app open on one of your computers, it is indexed there for free\.$/);
                    const agreed = await attach(chat.id, 'warranty.txt', true);
                    expect(agreed.status).toBe(201);
                    expect(agreed.data.indexed).toBe('server');
                    expect(agreed.data.chat.pendingAttachments[0]).toMatchObject({ name: 'warranty.txt', indexed: 'server' });
                    await indexFiles(owner);
                    const held = await IndexedFile.findOne({ owner, path: { $regex: `^chat:${chat.id}:` } });
                    expect(held.count).toBeGreaterThanOrEqual(8);
                    expect(held.pieces.every((piece) => piece.numbers?.length > 0)).toBe(true);
                    expect((await FileSearch.findOne({ owner })).owed).toBeGreaterThan(0);

                    // The reply is sent the passages that bear on the question, not the whole document.
                    state.chatCalls.length = 0;
                    await send(chat.id, { content: 'How many months does the warranty last from the day of purchase?' });
                    const sent = state.chatCalls[0].messages;
                    expect(sent[0].content).toContain('Passages from the long documents attached to this chat that bear on the newest message, word for word, each after its document\'s name. When your reply uses one, name the document.\n\nDocument: warranty.txt\nSection 17. The warranty lasts 27 months');
                    expect(sent.at(-1).content).toMatch(/^Document "warranty\.txt" \([\d,]+ characters, too long to send whole/);
                    expect(sent.at(-1).content).not.toContain('Ordinary wording about delivery');

                    // With a computer of theirs whose desktop app can index, it is indexed there for free, without asking.
                    const computer = await Device.create({ name: 'Desk', hostname: 'desk', kind: 'companion', registeredBy: owner, keyHash: 'x' });
                    const embedded = [];
                    deviceGateway.isOnline = (id) => String(id) === computer.id || gateway.isOnline.call(deviceGateway, id);
                    deviceGateway.canEmbed = (id) => String(id) === computer.id;
                    deviceGateway.embed = async (id, texts) => {
                        embedded.push(texts.length);
                        return (await standIn(texts)).map((vector) => Buffer.from(Int8Array.from(vector, (value) => Math.round(value * 127)).buffer));
                    };
                    const owed = (await FileSearch.findOne({ owner })).owed;
                    const other = await newChat({ model: 'qwen2.5-coder:7b' });
                    const free = await attach(other.id, 'warranty.txt', false);
                    expect(free.status).toBe(201);
                    expect(free.data.indexed).toBe('device');
                    for (let tries = 0; tries < 100 && !(await IndexedFile.findOne({ owner, path: { $regex: `^chat:${other.id}:` } }))?.pieces[0]?.numbers; tries += 1) await wait(20);
                    expect(embedded.reduce((sum, count) => sum + count, 0)).toBeGreaterThanOrEqual(8);
                    expect((await IndexedFile.findOne({ owner, path: { $regex: `^chat:${other.id}:` } })).pieces[0].numbers.length).toBeGreaterThan(0);
                    expect((await FileSearch.findOne({ owner })).owed).toBe(owed);

                    // Taking the document off before sending forgets its pieces.
                    await remove(`/chats/${other.id}/attachments/${free.data.chat.pendingAttachments[0].id}`);
                    expect(await IndexedFile.exists({ owner, path: { $regex: `^chat:${other.id}:` } })).toBeNull();
                    await Device.deleteOne({ _id: computer._id });
                } finally {
                    Object.assign(deviceGateway, gateway);
                    state.contextLength = usual;
                    for (const [name, value] of Object.entries(kept)) {
                        if (value === undefined) delete process.env[name];
                        else process.env[name] = value;
                    }
                }
            });

            test('a long file from the person\'s own computer stays on that computer: kept, searched and forgotten there, sent again when it is back', async () => {
                const usual = state.contextLength;
                state.contextLength = 4096;
                const gateway = { isOnline: deviceGateway.isOnline, canEmbed: deviceGateway.canEmbed, canKeep: deviceGateway.canKeep, keep: deviceGateway.keep, search: deviceGateway.search, forget: deviceGateway.forget };
                const filler = Array.from({ length: 24 }, (_, n) => `Section ${n}. ${'Ordinary wording about delivery and returns. '.repeat(12)}`);
                filler[17] = 'Section 17. The warranty lasts 27 months from the day of purchase.';
                const long = Buffer.from(filler.join('\n\n'));
                try {
                    await testStartup.loginAsUser('admin');
                    const owner = testStartup.admin.id;
                    const computer = await Device.create({ name: 'Desk', hostname: 'desk', kind: 'companion', registeredBy: owner, keyHash: 'x' });
                    const kept = [];
                    const searched = [];
                    const forgotten = [];
                    let reachable = false;
                    deviceGateway.isOnline = (id) => String(id) === computer.id || gateway.isOnline.call(deviceGateway, id);
                    deviceGateway.canEmbed = (id) => String(id) === computer.id;
                    deviceGateway.canKeep = (id) => String(id) === computer.id;
                    deviceGateway.keep = async (id, key, name, texts) => {
                        if (!reachable) throw new Error('The computer dropped out');
                        kept.push({ id: String(id), key, name, count: texts.length });
                    };
                    deviceGateway.search = async (id, keys, query, rules) => {
                        searched.push({ id: String(id), keys, query, rules });
                        return [{ key: keys[0], name: 'warranty.txt', at: 17, text: 'Section 17. The warranty lasts 27 months from the day of purchase.' }];
                    };
                    deviceGateway.forget = async (id, keys) => { forgotten.push({ id: String(id), keys }); };

                    // Its computer drops out as it is attached: nothing is put on the server, and the pieces wait for it.
                    const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                    const attached = await post(`/chats/${chat.id}/attachments?name=warranty.txt`, long, { headers: { 'Content-Type': 'application/octet-stream' } });
                    expect(attached.status).toBe(201);
                    expect(attached.data).toMatchObject({ indexed: 'device', kept: 'device' });
                    expect(attached.data.chat.pendingAttachments[0]).toMatchObject({ name: 'warranty.txt', indexed: 'device', kept: 'device' });
                    const key = `chat:${chat.id}:${attached.data.chat.pendingAttachments[0].id}`;
                    for (let tries = 0; tries < 20; tries += 1) await wait(10);
                    expect(kept).toEqual([]);
                    expect(await IndexedFile.exists({ owner, path: key })).toBeNull();

                    // Back online, the computer is sent the pieces it missed.
                    reachable = true;
                    deviceGateway.emit('online', computer.id, {}, false);
                    for (let tries = 0; tries < 100 && kept.length === 0; tries += 1) await wait(20);
                    expect(kept).toEqual([{ id: computer.id, key, name: 'warranty.txt', count: expect.any(Number) }]);
                    expect(kept[0].count).toBeGreaterThanOrEqual(8);
                    expect(await IndexedFile.exists({ owner, path: key })).toBeNull();

                    // The reply is sent what the computer found, searched there with the server's own rules.
                    state.chatCalls.length = 0;
                    await send(chat.id, { content: 'How many months does the warranty last from the day of purchase?' });
                    expect(searched).toEqual([{ id: computer.id, keys: [key], query: 'How many months does the warranty last from the day of purchase?', rules: expect.objectContaining({ lift: expect.any(Number), floor: expect.any(Number), limit: expect.any(Number) }) }]);
                    const sent = state.chatCalls[0].messages;
                    expect(sent[0].content).toContain('Document: warranty.txt\nSection 17. The warranty lasts 27 months');
                    expect(sent.at(-1).content).not.toContain('Ordinary wording about delivery');

                    // Deleting the chat tells the computer to forget it.
                    await remove(`/chats/${chat.id}`);
                    expect(forgotten).toEqual([{ id: computer.id, keys: [key] }]);
                    await Device.deleteOne({ _id: computer._id });
                } finally {
                    Object.assign(deviceGateway, gateway);
                    state.contextLength = usual;
                }
            });

            test('folders on the person\'s own computer are searched there, free and for anyone: passages come back under their paths, and the page lists and removes them', async () => {
                const gateway = { isOnline: deviceGateway.isOnline, folders: deviceGateway.folders, canFolders: deviceGateway.canFolders, searchFolders: deviceGateway.searchFolders, removeFolder: deviceGateway.removeFolder };
                const where = 'C:\\Users\\sam\\Notes';
                try {
                    await testStartup.loginAsUser('user');
                    const owner = testStartup.user.id;
                    const computer = await Device.create({ name: 'Desk', hostname: 'desk', kind: 'companion', registeredBy: owner, keyHash: 'x' });
                    let online = true;
                    let held = [{ key: 'folder-0123456789abcdef', path: where, files: 3, pieces: 12, state: 'ready', problem: null, at: 1 }];
                    const searched = [];
                    const removed = [];
                    deviceGateway.isOnline = (id) => (String(id) === computer.id ? online : gateway.isOnline.call(deviceGateway, id));
                    deviceGateway.canFolders = (id) => String(id) === computer.id;
                    deviceGateway.folders = (id) => (String(id) === computer.id ? held : []);
                    deviceGateway.searchFolders = async (id, query, rules) => {
                        searched.push({ id: String(id), query, rules });
                        if (/hello/i.test(query)) return [];
                        return [{ path: `${where}\\kettle.txt`, at: 0, text: 'The warranty on the blue kettle lasts 27 months.', matches: true }];
                    };
                    deviceGateway.removeFolder = async (id, key) => {
                        removed.push({ id: String(id), key });
                        held = held.filter((folder) => folder.key !== key);
                        return { removed: true };
                    };

                    // The page lists what the online computer said it holds: a path and counts, never the files.
                    const listed = (await get('/local-folders')).data;
                    expect(listed.folders).toEqual([{ key: 'folder-0123456789abcdef', path: where, files: 3, pieces: 12, state: 'ready', problem: null, at: 1, deviceId: computer.id, deviceName: 'Desk' }]);
                    expect(listed.computers).toEqual([{ id: computer.id, name: 'Desk' }]);

                    // A reply is sent what the computer found, under the file's path and the computer's name; this person
                    // cannot use paid file search, yet may search their own computer, and is not offered indexing.
                    const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                    state.chatCalls.length = 0;
                    await send(chat.id, { content: 'How long is the warranty on the blue kettle?' });
                    expect(searched[0]).toEqual({ id: computer.id, query: 'How long is the warranty on the blue kettle?', rules: expect.objectContaining({ lift: expect.any(Number), floor: expect.any(Number), limit: expect.any(Number), nearest: false }) });
                    const system = state.chatCalls[0].messages[0].content;
                    expect(system).toContain(`File: ${where}\\kettle.txt (on their computer Desk)\nThe warranty on the blue kettle lasts 27 months.`);
                    expect(system).toContain('When your reply uses one, say which file it is from by its path');
                    const names = state.chatCalls[0].tools.map((tool) => tool.function.name);
                    expect(names).toContain('find_in_my_files');
                    expect(names).not.toContain('index_my_folder');
                    expect(state.chatCalls[0].tools.find((tool) => tool.function.name === 'find_in_my_files').function.description).not.toContain('FilesystemOne');

                    // Small talk brings nothing; a short follow-up is searched again with the question before it.
                    state.chatCalls.length = 0;
                    searched.length = 0;
                    await send(chat.id, { content: 'hello' });
                    expect(state.chatCalls[0].messages[0].content).not.toContain('own files that bear');
                    expect(searched.map((one) => one.query)).toEqual(['hello']);
                    searched.length = 0;
                    deviceGateway.searchFolders = async (id, query) => {
                        searched.push({ query });
                        return /kettle/.test(query) ? [{ path: `${where}\\kettle.txt`, at: 0, text: 'The warranty on the blue kettle lasts 27 months.', matches: true }] : [];
                    };
                    await send(chat.id, { content: 'How long is the warranty on the blue kettle?' });
                    searched.length = 0;
                    state.chatCalls.length = 0;
                    await send(chat.id, { content: 'And from which day does it start?' });
                    expect(searched.map((one) => one.query)).toEqual(['And from which day does it start?', 'How long is the warranty on the blue kettle?\nAnd from which day does it start?']);
                    expect(state.chatCalls[0].messages[0].content).toContain(`File: ${where}\\kettle.txt (on their computer Desk)`);

                    // A model searches itself.
                    state.chatCalls.length = 0;
                    state.toolPlan = [[['find_in_my_files', { query: 'kettle warranty' }]]];
                    await send(chat.id, { content: 'look in my notes' });
                    expect(state.chatCalls[1].messages.at(-1).content).toMatch(/^File: C:\\Users\\sam\\Notes\\kettle\.txt \(on their computer Desk\)\nThe warranty on the blue kettle lasts 27 months\.[^]*Name the file's path for each passage you use\./);

                    // Removing goes to that computer; an unknown folder, or a computer gone offline, is refused.
                    expect((await remove(`/local-folders/${computer.id}/folder-ffffffffffffffff`)).status).toBe(404);
                    expect((await remove(`/local-folders/${computer.id}/folder-0123456789abcdef`)).status).toBe(200);
                    expect(removed).toEqual([{ id: computer.id, key: 'folder-0123456789abcdef' }]);
                    expect((await get('/local-folders')).data.folders).toEqual([]);
                    held = [{ key: 'folder-0123456789abcdef', path: where, files: 3, pieces: 12, state: 'ready', problem: null, at: 1 }];
                    online = false;
                    expect((await remove(`/local-folders/${computer.id}/folder-0123456789abcdef`)).data.code).toBe('DEVICE_OFFLINE');
                    expect((await get('/local-folders')).data.folders).toEqual([]);
                    // With the computer offline the model is not offered a search it cannot make.
                    state.chatCalls.length = 0;
                    state.toolPlan = [];
                    await send(chat.id, { content: 'hello again' });
                    expect((state.chatCalls[0].tools || []).map((tool) => tool.function.name)).not.toContain('find_in_my_files');
                    await Device.deleteOne({ _id: computer._id });
                } finally {
                    Object.assign(deviceGateway, gateway);
                    state.toolPlan = [];
                }
            });

            test('what a desktop app says of its folders is checked, and a follow-up is searched with the question before it only when it finds nothing alone', async () => {
                expect(foldersFrom([{ key: 'folder-0123456789abcdef', path: 'D:\\Notes', files: '4', pieces: 9, state: 'odd' }, { key: '../x', path: 'D:\\x' }, { key: 'folder-abcdef0123456789' }, null])).toEqual([{ key: 'folder-0123456789abcdef', path: 'D:\\Notes', files: 4, pieces: 9, state: 'ready', problem: null, at: null }]);
                expect(foldersFrom('nonsense')).toEqual([]);

                const chat = (...asked) => ({ messages: asked.map((content, at) => ({ role: at % 2 === 0 ? 'user' : 'assistant', content })) });
                expect(searchRequest(chat('Which hotel did I book in Kanazawa?', 'Hotel Kiyomi.', 'For how many nights?'))).toBe('Which hotel did I book in Kanazawa?\nFor how many nights?');
                expect(searchRequest(chat('Which contractor did we go with?', 'Halvorsen.', 'And how long will they take?'))).toBe('Which contractor did we go with?\nAnd how long will they take?');
                // Small talk, a full new request and a first message are left as they are.
                for (const request of ['thanks, that helps', 'ok', 'that is all for now', 'Write a limerick about a cat.', 'What is the capital of Peru?']) expect(searchRequest(chat('Which hotel did I book?', 'Kiyomi.', request))).toBe(request);
                expect(searchRequest(chat('What size were they?'))).toBe('What size were they?');

                const asked = [];
                const search = (found) => async (text) => {
                    asked.push(text);
                    return found(text);
                };
                const followUp = chat('Remind me which floor tiles we liked.', 'Calacatta.', 'What size were they?');
                expect(await followUpSearch(followUp, search((text) => (/tiles/.test(text) ? [{ text: '60x120 cm', matches: true }] : [{ text: 'other', matches: false }])))).toEqual([{ text: '60x120 cm', matches: true }]);
                expect(asked).toEqual(['What size were they?', 'Remind me which floor tiles we liked.\nWhat size were they?']);
                // A request that points with "this" yet finds its own matches is searched once, as asked.
                asked.length = 0;
                await followUpSearch(chat('Write a cold email.', 'Here.', 'Proofread this landing page copy'), search(() => [{ text: 'copy editing', matches: true }]));
                expect(asked).toEqual(['Proofread this landing page copy']);
                expect(fileRecallLines([])).toBe('');
            });
        });

        test('a model that can use tools is handed each skill by name, opens one when it fits, and keeps what it opened', async () => {
            const copy = SKILLS.find((skill) => skill.id === 'marketing-copywriting');
            const grill = SKILLS.find((skill) => skill.id === 'engineering-grilling');
            const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'marketing-copywriting', 'engineering-grilling'] });
            state.toolPlan = [[['open_skill', { skill: 'copywriting' }]]];
            state.chatReply = 'Here is the headline.';
            const { events: list } = await send(chat.id, { content: 'write a headline' });

            // Mollama's own skill is sent in full; the others only by name and description, inside one function.
            const first = state.chatCalls[0];
            expect(state.guidesSeen).toBeGreaterThan(0);
            expect(first.messages.map((message) => message.role)).toEqual(['user']);
            const opener = (request) => request.tools.find((tool) => tool.function.name === 'open_skill');
            expect(opener(first).function.description).toContain(`- Copywriting: ${copy.description}`);
            // A model is told whose the instructions are: some wrote a skill's own questions back to the user as the answer.
            expect(opener(first).function.description).toMatch(/weigh every skill on it against the request and open each one that bears on it, not only the first that fits/);
            expect(opener(first).function.description).toMatch(/^Open one of this chat's skills and get its full instructions\. .*The instructions are written for you and the user does not see them: do what they say in your reply, and do not repeat them back\.\n- /);
            expect(opener(first).function.description).toContain(`- Grilling: ${grill.description}`);
            expect([...opener(first).function.parameters.properties.skill.enum].sort()).toEqual(['Copywriting', 'Grilling']);
            // Room is kept for the largest skill that may be opened.
            expect(first.options.num_ctx).toBeGreaterThanOrEqual(8192);

            // The skill's own page comes back as the answer, and the chat shows the step.
            // It ends with the skills it goes with, those on in the chat apart from those in the library.
            const opened = state.chatCalls[1].messages.at(-1);
            expect(opened.role).toBe('tool');
            expect(opened.content.startsWith(copy.text)).toBe(true);
            expect(unreminded(opened.content).slice(copy.text.length)).toMatch(/^\n\nGOES WITH\n(On in this chat, open with open_skill when the request needs it: .+\.\n)?In the library, not on: .+\. When one is needed, ask the user with ask_user to turn it on \(choices "Turn on <name>" and "Go on without it"\)\.$/);
            expect(list.find((event) => event.type === 'tool')).toMatchObject({ tool: 'Skill', input: 'Copywriting' });
            expect(list.at(-1).reply.steps.map(({ tool, input, failed }) => ({ tool, input, failed: failed || null }))).toEqual([{ tool: 'Skill', input: 'Copywriting', failed: null }]);
            expect(list.at(-1).reply.content).toBe('Here is the headline.');

            // From then on that skill is sent in full and is no longer on the list.
            state.chatCalls.length = 0;
            await send(chat.id, { content: 'another one' });
            expect(state.chatCalls[0].messages[0].content).toContain(copy.text);
            expect(opener(state.chatCalls[0]).function.parameters.properties.skill.enum).toEqual(['Grilling']);

            // A skill called by its own name is opened all the same; a name that is no skill is answered plainly.
            state.chatCalls.length = 0;
            state.toolPlan = [[['Grilling', {}], ['open_skill', { skill: 'nothing here' }]]];
            const { events: more } = await send(chat.id, { content: 'grill me' });
            const answers = state.chatCalls[1].messages.filter((message) => message.role === 'tool');
            expect(answers[0].content.startsWith(grill.text)).toBe(true);
            expect(answers[1].content).toMatch(/^There is no skill by that name in this chat\. The skills are: Grilling\.$/);
            expect(more.at(-1).reply.steps.map(({ tool, input, failed }) => ({ tool, input, failed: failed || null }))).toEqual([{ tool: 'Skill', input: 'Grilling', failed: null }, { tool: 'Skill', input: 'nothing here', failed: 'failed' }]);

            // With every skill opened there is nothing left to list, so the function is gone.
            state.chatCalls.length = 0;
            await send(chat.id, { content: 'thanks' });
            expect((state.chatCalls[0].tools || []).some((tool) => tool.function.name === 'open_skill')).toBe(false);
            expect(state.chatCalls[0].messages[0].content).toContain(grill.text);
        });

        test('skills are linked by what they say about each other, with no model: only names written as skills count', async () => {
            const skill = (id, name, text, source = 'demo') => ({ id: `${source}-${id}`, name, source, text });
            const all = [
                skill('cold-email', 'Cold Email', 'Write the email. For the subject line use the `copywriting` skill.'),
                skill('copywriting', 'Copywriting', 'Pair with the Customer Research skill. See scripts/pr or https://x.example/pr; a PR and a pdf are not skills.'),
                skill('customer-research', 'Customer Research', 'Run /cold-email when the list is ready.'),
                skill('pr', 'PR', 'Opens a pull request.'),
                skill('review', 'Review', 'A review of the week.'),
                skill('weekly', 'Weekly', 'Every week, review what happened.'),
                skill('copywriting', 'Copywriting', 'Another project\'s skill of the same name.', 'other'),
                skill('anatomy', 'Anatomy', 'Draws machines.'),
                skill('hairline-create', 'Hairline Create', 'Line figures.')
            ];
            const links = skillLinks(all, 'Anatomy and Hairline Create together\nAnatomy draws it; Hairline Create moves one part.\n\nA plain question\nNo skill.');
            const names = (id) => links.get(id).map((one) => all.find((s) => s.id === one).name);
            // A backtick name, "the X skill" and a /command all count, and every link goes both ways.
            expect(names('demo-cold-email')).toEqual(expect.arrayContaining(['Copywriting', 'Customer Research']));
            expect(names('demo-copywriting')).toEqual(expect.arrayContaining(['Cold Email', 'Customer Research']));
            // A path, an address, or a short or one-word name used as an ordinary word does not.
            expect(names('demo-pr')).toEqual([]);
            expect(names('demo-review')).toEqual([]);
            // Two skills of the same name are never linked to each other.
            expect(names('other-copywriting')).not.toContain('Copywriting');
            // The combining guide links the skills it names together.
            expect(names('demo-anatomy')).toEqual(['Hairline Create']);

            // On the real library: Mollama's own figure skills are linked through the guide, and no skill has more than six links.
            const real = skillLinks(SKILLS.filter((one) => one.source !== 'mollama'), fs.readFileSync(new URL('../../server/instructions/library/skill-map/examples/combining.md', import.meta.url), 'utf8'));
            expect(real.get('anatomy-anatomy')).toEqual(expect.arrayContaining(['hairline-hairline-create']));
            expect([...real.values()].every((list) => list.length <= 6)).toBe(true);
        });

        test('find_skill also brings the skills its best matches go with', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.toolPlan = [[['find_skill', { query: 'anatomy' }]]];
            await send(chat.id, { content: 'draw an engine' });
            const answer = state.chatCalls[1].messages.find((message) => message.role === 'tool').content;
            expect(answer).toContain('- Anatomy (');
            expect(answer).toMatch(/- Hairline Create \([^)]+\): .* Goes with Anatomy\./);
        });

        test('a model can look in the skill library for a skill that is not on, and is told it cannot turn one on', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.toolsSeen = [];
            state.toolPlan = [[['find_skill', { query: 'cold email' }], ['find_skill', { query: 'zzzz' }]]];
            state.chatReply = 'Turn on Cold Email under Skills.';
            const { events: list } = await send(chat.id, { content: 'write a cold email' });

            const finder = state.toolsSeen[0].find((tool) => tool.function.name === 'find_skill');
            expect(finder.function.description).toContain(`Search the library of ${SKILLS.length - 4} skills`);
            expect(finder.function.description).toMatch(/You cannot turn a skill on yourself: when one is needed, ask the user to turn it on with ask_user/);
            const answers = state.chatCalls[1].messages.filter((message) => message.role === 'tool');
            const cold = SKILLS.find((skill) => skill.id === 'marketing-cold-email');
            expect(answers[0].content.split('\n')[0]).toMatch(/^These skills are not turned on in this chat\. When one is needed for this request, ask the user to turn it on: call ask_user/);
            expect(answers[0].content.split('\n')[1]).toBe(`- Cold Email (Marketing (Corey Haines)): ${cold.description}`);
            // Five matches at most, and up to three skills the best two go with.
            expect(answers[0].content.split('\n').length).toBeLessThanOrEqual(9);
            expect(answers[0].content).not.toContain(cold.text.slice(40, 200));
            expect(answers[1].content).toBe('No skill in the library matches. Answer without one.');
            expect(list.at(-1).reply.steps.map(({ tool, input }) => ({ tool, input }))).toEqual([{ tool: 'Skill library', input: 'cold email' }, { tool: 'Skill library', input: 'zzzz' }]);
            // Looking is all it does: the chat's skills are unchanged.
            expect((await get(`/chats/${chat.id}`)).data.chat.skills).toEqual(['components', 'skill-map', 'richmd-rich-md-first', 'explainer-visual-explainer']);

            // A skill that is already on is not offered again by the search.
            state.toolsSeen = [];
            state.chatCalls.length = 0;
            state.toolPlan = [[['find_skill', { query: 'cold email' }]]];
            const has = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'marketing-cold-email'] });
            await send(has.id, { content: 'write a cold email' });
            expect(state.chatCalls[1].messages.find((message) => message.role === 'tool').content).not.toContain('- Cold Email (');

            // Whole words are matched, the name counts most, and filler words are ignored.
            const names = (query) => rankSkills(SKILLS, query).map((skill) => skill.name);
            expect(names('cold email for bakery owner delivery app')[0]).toBe('Cold Email');
            expect(names('app launch planning')[0]).toMatch(/Launch/);
            expect(names('app launch planning')).not.toContain('Webapp Testing');
            expect(names('app launch planning')).not.toContain('Apple Mail Setup');
            expect(names('grill me on my plans')[0]).toBe('Grilling');
            expect(names('help with the new')).toEqual([]);
            expect(names('')).toEqual([]);

            // A model that cannot use tools is offered nothing.
            state.toolsSeen = [];
            setWordRoom(Infinity);
            state.noTools = true;
            const plain = await newChat({ model: 'qwen2.5-coder:7b' });
            await send(plain.id, { content: 'hello' });
            state.noTools = false;
            expect(state.toolsSeen).toEqual([null]);
        });

        test('a skill may ship files: they are listed, read by their path only, and handed to a model one at a time', async () => {
            const hairline = SKILLS.find((skill) => skill.id === 'hairline-hairline-create');
            const onDisk = (name) => fs.readFileSync(new URL(`../../server/instructions/library/hairline/hairline-hairline-create/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
            const paths = hairline.files.map((entry) => entry.path);
            expect(paths).toEqual(['bench.html', 'build.mjs', 'concepts.md', 'examples/gears.js', 'examples/lever.js', 'examples/README.md', 'examples/riffle.js', 'examples/slider.js', 'examples/spring-button.js', 'examples/terrain.js', 'kernel.js', 'look.md', 'look.mjs', 'read.mjs', 'rules.md', 'source.md', 'validate.mjs']);
            // The kit is its project's own, unchanged: the engine carries the mark its authors put on it.
            expect(onDisk('kernel.js')).toMatch(/^\/\* hairline kernel sha256:[0-9a-f]{64} \*\//);
            // Each skill that ships files has them beside its page, and every file it lists is there to read.
            const withFiles = SKILLS.filter((skill) => (skill.files || []).length > 0);
            expect(withFiles.map((skill) => skill.id)).toEqual(expect.arrayContaining(['skill-map', 'anatomy-anatomy', 'hairline-hairline-create', 'richmd-rich-md-first', 'explainer-visual-explainer', 'marketing-cold-email', 'engineering-tdd', 'anthropic-internal-comms', 'dex-dhh-rails-style']));
            expect(withFiles.length).toBeGreaterThan(140);
            for (const skill of withFiles) for (const file of skill.files) expect(fs.existsSync(`${skill.folder}/${file.path}`)).toBe(true);

            // The page that shows a figure asks for the files by path.
            expect((await get('/skills')).data.skills.find((skill) => skill.id === hairline.id).files).toEqual(paths);
            const fileOf = (id, path) => client.get(`/api/v1/skills/${id}/file?path=${encodeURIComponent(path)}`, { validateStatus: () => true });
            const bench = await fileOf(hairline.id, 'bench.html');
            expect(bench.status).toBe(200);
            expect(bench.data).toMatchObject({ success: true, skill: hairline.id, path: 'bench.html', text: onDisk('bench.html') });
            expect(bench.data.text).toContain('<script id="hl-kernel">/*KERNEL*/</script>');
            expect(bench.data.text).toContain('/*FIGURE*/');
            expect((await fileOf(hairline.id, 'examples/terrain.js')).data.text).toBe(onDisk('examples/terrain.js'));
            // Nothing but a listed file is ever read: no way up and out of the folder, and no other skill's page.
            for (const outside of ['../hairline-hairline-create.md', '../../THIRD_PARTY.md', 'examples/../../hairline-hairline-adopt.md', 'nothing.js', '/etc/passwd', 'kernel.js/..']) {
                expect((await fileOf(hairline.id, outside)).status, outside).toBe(404);
            }
            expect((await fileOf(hairline.id, 'a<b>.js')).status).toBe(400);
            expect((await fileOf('engineering-grilling', 'kernel.js')).status).toBe(404);
            expect((await fileOf('not-a-skill', 'kernel.js')).status).toBe(404);

            // A model reads one file at a time, when the skill's own page sends it there.
            const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', hairline.id] });
            state.chatCalls.length = 0;
            state.toolPlan = [[['open_skill_file', { skill: hairline.id, file: 'rules.md' }], ['open_skill_file', { skill: 'Hairline Create', file: 'missing.md' }]]];
            const { events: list } = await send(chat.id, { content: 'draw a figure' });
            const reader = state.chatCalls[0].tools.find((tool) => tool.function.name === 'open_skill_file');
            expect(reader.function.description).toContain(`\n- ${hairline.id}: ${paths.join(', ')}`);
            expect(reader.function.parameters.properties.skill.enum).toEqual([hairline.id]);
            // Room is kept for a file to be read without pushing the conversation out.
            expect(state.chatCalls[0].options.num_ctx).toBeGreaterThanOrEqual(16384);
            const answers = state.chatCalls[1].messages.filter((message) => message.role === 'tool');
            expect(answers[0].content).toBe(onDisk('rules.md'));
            expect(answers[1].content).toMatch(/^That skill has no file by that name\. Its files are: bench\.html, build\.mjs, /);
            expect(list.at(-1).reply.steps.map(({ tool, input, failed }) => ({ tool, input, failed: failed || null }))).toEqual([
                { tool: 'Skill file', input: 'rules.md (Hairline Create)', failed: null },
                { tool: 'Skill file', input: 'missing.md (Hairline Create)', failed: 'failed' }
            ]);

            // A chat whose skills have no files is not offered the function, and neither is a model that cannot use tools.
            state.chatCalls.length = 0;
            const bare = SKILLS.find((skill) => skill.source !== 'mollama' && !(skill.files || []).length);
            const plain = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', bare.id] });
            await send(plain.id, { content: 'hello' });
            expect(state.chatCalls[0].tools.some((tool) => tool.function.name === 'open_skill_file')).toBe(false);

            client.clearCookies();
            client.authenticatedAs = null;
            expect((await fileOf(hairline.id, 'bench.html')).status).toBe(401);
            await testStartup.loginAsUser('user');
        });

        test('the Hairline build makes the checks of the skill\'s validate command: a figure with something to fix goes back once before it is shown', async () => {
            const onDisk = (name) => fs.readFileSync(new URL(`../../server/instructions/library/hairline/hairline-hairline-create/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
            const riffle = onDisk('examples/riffle.js').trim();
            // A clock of its own and a colour of its own, both against the skill's rules.
            const wrong = riffle.replace(/\bhairline\s*\(\s*\{(?![\s\S]*\bhairline\s*\(\s*\{)/, (found) => `setTimeout(() => {}, 10);\nconst tint = "#ff0000";\n${found}`);
            expect(wrong).not.toBe(riffle);
            const chat = await readChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'hairline-hairline-create'] });

            // Both of the kit's own examples pass, so the checks are not stricter than the skill's.
            state.chatCalls.length = 0;
            state.toolPlan = [[['hairline_build', { code: riffle }]]];
            await send(chat.id, { content: 'draw the riffle' });
            expect(state.chatCalls[1].messages.at(-1).content).toMatch(/^Built hairline-riffle\.html and showed it to the user in the chat\. validate: ok/);

            // The first build of a faulty figure shows nothing and says what to fix, in the validator's own words.
            state.chatCalls.length = 0;
            state.toolPlan = [[['hairline_build', { code: wrong }]], [['hairline_change', { change: [{ find: 'setTimeout(() => {}, 10);', replace: '' }, { find: 'const tint = "#ff0000";', replace: '' }] }]]];
            const mended = await send(chat.id, { content: 'draw it again' });
            const told = state.chatCalls[1].messages.at(-1).content;
            expect(told).toMatch(/^FAILED \(attempt 1 of 8\): paint: rule 04\. /);
            expect(told).toContain('\nclock: rule 07. The figure runs a clock of its own.');
            // It is told to send only what changes, and, not having read it, what a figure may call.
            expect(told).toContain('\nNEXT: Mend it with hairline_change: send only the lines that change, giving their numbers in lines.\n');
            expect(told).toContain('\n\nWhat a figure may call, from kernel.js (nothing else exists):\n/* hairline kernel sha256:');
            expect(told).toContain('Cam(azDeg, k, S)');
            expect(told).not.toContain('var HL');
            expect(state.chatCalls[2].messages.at(-1).content).toMatch(/validate: ok/);
            expect(mended.events.at(-1).reply.content.match(/<Frame /g)).toHaveLength(1);

            // Built once with faults and never again: the figure held back is shown when the reply ends.
            state.chatCalls.length = 0;
            state.toolPlan = [[['hairline_build', { code: wrong }]]];
            state.chatReply = 'I could not finish the figure.';
            const left = await send(chat.id, { content: 'one more' });
            expect(left.events.at(-1).reply.content.match(/<Frame /g)).toHaveLength(1);
            expect(left.events.at(-1).reply.content).toContain('I could not finish the figure.');

            // Sent again unfixed, it is shown all the same with what is still wrong, so the person is not left with nothing.
            state.chatCalls.length = 0;
            state.toolPlan = [[['hairline_build', { code: wrong }]], [['hairline_build', { code: wrong }]]];
            const stuck = await send(chat.id, { content: 'and again' });
            expect(state.chatCalls[2].messages.at(-1).content).toMatch(/^Built hairline-riffle\.html and showed it to the user in the chat, with 2 still to fix:\npaint: /);
            expect(stuck.events.at(-1).reply.content.match(/<Frame /g)).toHaveLength(1);
            state.toolPlan = [];
        });

        test('a skill\'s build called before its page was read opens the skill instead, and builds when called again', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'hairline-hairline-create'] });
            state.chatCalls.length = 0;
            state.toolPlan = [[['hairline_build', { code: 'const x = 1;' }]], [['hairline_build', { code: 'const x = 1;' }]]];
            state.chatReply = 'Done.';
            const { events: list } = await send(chat.id, { content: 'draw a spring' });
            const opened = state.chatCalls[1].messages.at(-1).content;
            expect(opened).toMatch(/^hairline_build was not run: the Hairline Create skill had not been read in this chat\. Here it is\. Work by it, then call hairline_build again\.\n\nSKILL: Hairline Create/);
            // The skill comes with its index of worked figures and one small one, said to show the calls, not the object.
            expect(opened).toContain('examples/README.md:');
            expect(opened).toContain('examples/spring-button.js (shows how a script is written; it is not the object you were asked for: build the parts of that object):');
            // A build that is an example with little changed is caught, unless the request names the example's own object.
            const hairlineSkill = SKILLS.find((skill) => skill.id === 'hairline-hairline-create');
            const lever = fs.readFileSync(new URL('../../server/instructions/library/hairline/hairline-hairline-create/examples/lever.js', import.meta.url), 'utf8');
            const renamed = lever.replace(/lever/g, 'door').replace(/plank/g, 'panel');
            expect(copiedExample(hairlineSkill, renamed, 'Draw a door swinging open on its hinge.')).toMatchObject({ file: 'examples/lever.js' });
            expect(copiedExample(hairlineSkill, renamed, 'Draw a lever lifting a block.')).toBeNull();
            const spring = fs.readFileSync(new URL('../../server/instructions/library/hairline/hairline-hairline-create/examples/spring-button.js', import.meta.url), 'utf8');
            expect(copiedExample(hairlineSkill, spring.split('\n').slice(0, 6).join('\n'), 'Draw a door.')).toBeNull();
            // Once read, the same call builds (this one finds nothing to build).
            expect(state.chatCalls[2].messages.at(-1).content).toMatch(/^FAILED \(attempt 1 of 8\): A figure file ends with hairline\(/);
            expect(list.at(-1).reply.steps.map((step) => [step.tool, step.input])).toEqual([['Skill', 'Hairline Create'], ['Hairline build', 'Hairline Create']]);
        });

        test('study R7: thinking is set by the task when the chat sets none, and a person\'s own setting always wins', async () => {
            expect(thinkFor('qwen3:14b', undefined, { plain: true })).toBe(false);
            expect(thinkFor('gpt-oss:20b', undefined, { plain: true })).toBe('low');
            expect(thinkFor('qwen3.5:9b', undefined, { plain: true })).toBe(true);
            expect(thinkFor('gpt-oss:20b', undefined, { building: true })).toBe('high');
            expect(thinkFor('qwen3:14b', undefined, { plain: true, building: true })).toBe(true);
            expect(thinkFor('mistral-small:24b', undefined, {})).toBe(true);
            expect(thinkFor('gpt-oss:20b', true, { plain: true })).toBe(true);
            expect(thinkFor('qwen3:14b', false, { building: true })).toBe(false);
            // Qwen 3 with thinking off gets its makers' non-thinking sampling; with thinking on, Ollama's own settings.
            expect(samplingFor('qwen3:14b', false)).toEqual({ temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0 });
            expect(samplingFor('qwen3:14b', true)).toEqual({});
            expect(samplingFor('qwen3.5:9b', false)).toEqual({});
            expect(samplingFor('mistral-nemo:12b', false)).toEqual({ temperature: 0.3 });
            expect(keepsThinking('gpt-oss:20b')).toBe(true);
            expect(keepsThinking('qwen3:14b')).toBe(false);

            state.thinkingModel = true;
            state.models.push(installed('gpt-oss:20b', 13000), installed('qwen3:14b', 9000));
            // A build turn on GPT-OSS thinks hard, and its thinking goes back with each of its calls in the same reply.
            const oss = await newChat({ model: 'gpt-oss:20b', skills: ['components', 'hairline-hairline-create'] });
            state.chatCalls.length = 0;
            state.toolPlan = [{ thought: 'The figure needs a spring and a cap.', calls: [['open_skill', { skill: 'Hairline Create' }]] }, { thought: 'Now the sum.', calls: [['calculator', { expression: '2 + 2' }]] }];
            state.chatReply = 'Done.';
            await send(oss.id, { content: 'draw a spring' });
            expect(state.chatCalls.slice(1).every((request) => request.think === 'high')).toBe(true);
            const sent = state.chatCalls[2].messages.filter((message) => message.tool_calls);
            expect(sent.map((message) => message.thinking)).toEqual(['The figure needs a spring and a cap.', 'Now the sum.']);
            // Not for another family, and a person who turned thinking off is not overruled.
            const qwen = await newChat({ model: 'qwen3:14b', options: { think: false } });
            state.chatCalls.length = 0;
            state.toolPlan = [{ thought: 'Hmm.', calls: [['calculator', { expression: '2 + 2' }]] }];
            await send(qwen.id, { content: 'what is 2 + 2' });
            expect(state.chatCalls[0].think).toBe(false);
            expect(state.chatCalls[0].options).toMatchObject({ temperature: 0.7, top_p: 0.8, top_k: 20, min_p: 0 });
            expect(state.chatCalls[1].messages.find((message) => message.tool_calls).thinking).toBeUndefined();
            const chosen = await newChat({ model: 'gpt-oss:20b', options: { think: true, temperature: 0.2 }, skills: ['components', 'hairline-hairline-create'] });
            state.chatCalls.length = 0;
            await send(chosen.id, { content: 'draw a spring' });
            expect(state.chatCalls[0].think).toBe(true);
            expect(state.chatCalls[0].options.temperature).toBe(0.2);
            state.toolPlan = [];
        });

        test('study R8: once a build skill is opened, the chat is offered only its own functions and a few others, the same for every later step', async () => {
            const hairline = SKILLS.find((skill) => skill.id === 'hairline-hairline-create');
            expect(isBuildSkill(hairline)).toBe(true);
            expect(isBuildSkill(SKILLS.find((skill) => skill.id === 'explainer-visual-explainer'))).toBe(false);
            const tools = ['hairline_build', 'look_up_object', 'open_skill', 'ask_user', 'web_search', 'run_program', 'calculator', 'open_component', 'save_note'].map((fn) => ({ fn }));
            expect(buildToolsOnly(tools, [hairline], 'draw a spring').map((tool) => tool.fn)).toEqual(['hairline_build', 'look_up_object', 'calculator', 'open_component']);
            expect(buildToolsOnly(tools, [hairline], 'draw the newest iPhone, look it up online').map((tool) => tool.fn)).toContain('web_search');

            const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'hairline-hairline-create'] });
            state.toolsSeen = [];
            state.toolPlan = [[['open_skill', { skill: 'Hairline Create' }]], [['calculator', { expression: '2 + 2' }]]];
            state.chatReply = 'Done.';
            await send(chat.id, { content: 'draw a spring' });
            const names = (offered) => offered.map((tool) => tool.function.name);
            expect(names(state.toolsSeen[0])).toEqual(expect.arrayContaining(['open_skill', 'ask_user', 'save_note', 'date_time']));
            const narrow = names(state.toolsSeen[1]);
            expect(narrow).toEqual(expect.arrayContaining(['open_component', 'open_skill_file', 'hairline_build', 'look_up_object', 'calculator', 'save_to_files']));
            for (const hidden of ['open_skill', 'find_skill', 'ask_user', 'save_note', 'compress_context', 'list_my_files', 'read_my_file', 'date_time', 'read_web_page', 'run_program']) expect(narrow).not.toContain(hidden);
            // Fixed once: every later step, and the next message from its first step, are offered the same list.
            expect(names(state.toolsSeen[2])).toEqual(narrow);
            state.toolsSeen = [];
            await send(chat.id, { content: 'make it bigger' });
            expect(names(state.toolsSeen[0])).toEqual(narrow);
        });

        test('a component page asked for again in the same reply is answered with a short note, not the page', async () => {
            const page = (name) => COMPONENT_PAGES.find((one) => one.name === name).text;
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatCalls.length = 0;
            state.toolPlan = [[['open_component', { component: 'Badge' }]], [['open_component', { component: 'badge' }]], [['open_component', { component: 'Badge, Card' }]]];
            state.chatReply = 'Done.';
            await send(chat.id, { content: 'draw a badge' });
            expect(unreminded(state.chatCalls[1].messages.at(-1).content)).toBe(page('Badge'));
            expect(unreminded(state.chatCalls[2].messages.at(-1).content)).toBe('Badge: its page is already above in this reply. Write the component now in a ```component fence.');
            expect(unreminded(state.chatCalls[3].messages.at(-1).content)).toBe(`${page('Card')}\n\nBadge: its page is already above in this reply. Write the component now in a \`\`\`component fence.`);
            // A new reply gives the page again.
            state.chatCalls.length = 0;
            state.toolPlan = [[['open_component', { component: 'Badge' }]]];
            await send(chat.id, { content: 'another badge' });
            expect(unreminded(state.chatCalls[1].messages.at(-1).content)).toBe(page('Badge'));
        });

        test('a build that is a skill example renamed is sent back once without running, then runs if sent again', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'hairline-hairline-create'] });
            const lever = fs.readFileSync(new URL('../../server/instructions/library/hairline/hairline-hairline-create/examples/lever.js', import.meta.url), 'utf8');
            const renamed = lever.replace(/lever/g, 'door').replace(/plank/g, 'panel');
            state.chatCalls.length = 0;
            state.toolPlan = [[['open_skill', { skill: 'Hairline Create' }]], [['hairline_build', { code: renamed }]], [['hairline_build', { code: `${renamed}\n` }]]];
            state.chatReply = 'Done.';
            setBuildPlans(true);
            for (const step of [1, 2]) state.toolPlan[step][0][1].parts = 'door panel: 120 × 10 × 5, turns about the pivot';
            const { events: list } = await send(chat.id, { content: 'Draw an isometric figure of a door swinging open on its hinge.' }).finally(() => setBuildPlans());
            expect(state.chatCalls[2].messages.at(-1).content).toMatch(/^Nothing was built: \d+% of this script's lines are examples\/lever\.js as it is\./);
            expect(state.chatCalls[3].messages.at(-1).content).not.toMatch(/^Nothing was built: \d+%/);
            expect(list.at(-1).reply.steps[1].failed).toBe('failed');
            state.toolPlan = [];
        });

        test('a build script written out as a code block is built, never left for the person to run', async () => {
            const fn = (name) => ({ function: { name, parameters: {} } });
            const cad = 'from build123d import *\nbox = Box(10, 10, 10)\nexport_step(box, "output/clamp.step")';
            const written = scriptAsBuild(['Parts:', '- half ring: 25 mm inside, 3 mm thick', '- two ears with 5 mm holes', '```python', cad, '```', 'Shall I build it?'].join('\n'), [fn('cad_build')]);
            expect(written.calls).toEqual([{ function: { name: 'cad_build', arguments: { code: cad, name: 'clamp', parts: 'half ring: 25 mm inside, 3 mm thick\ntwo ears with 5 mm holes' } } }]);
            expect(written.text).not.toContain('```');
            expect(scriptAsBuild(['```python', cad, '```'].join('\n'), [fn('hairline_build')]).calls).toEqual([]);
            expect(scriptAsBuild(['```python', 'print(1)', '```'].join('\n'), [fn('cad_build')]).calls).toEqual([]);
            // A change written on one line with \n marks has its lines broken; an empty find is said plainly.
            expect(applyChanges('a\nb', [{ lines: '2', replace: 'x = 1\\n    y = 2\\nz()' }])).toEqual({ code: 'a\nx = 1\n    y = 2\nz()' });
            expect(applyChanges('a\nb', [{ lines: '2', replace: 'print("one\\n")' }])).toEqual({ code: 'a\nprint("one\\n")' });
            expect(applyChanges('a\nb', [{ find: '', replace: 'x' }]).problem).toBe('Change 1 has neither lines nor find text, so nothing was changed. Give the lines it replaces (the script has lines 1 to 2), or text copied exactly from it.');

            const terrain = fs.readFileSync(new URL('../../server/instructions/library/hairline/hairline-hairline-create/examples/terrain.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n').trim();
            const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'hairline-hairline-create'] });
            state.chatCalls.length = 0;
            state.toolPlan = [[['open_skill', { skill: 'Hairline Create' }]]];
            state.replyPlan = [['Here is the script:', '```js', terrain, '```', 'Do you want me to build it?'].join('\n'), 'Here it is.'];
            const { events: list } = await send(chat.id, { content: 'Draw the terrain.' });
            state.replyPlan = [];
            const reply = list.at(-1).reply;
            expect(reply.steps.map(({ tool, failed }) => ({ tool, failed: failed || null }))).toEqual([{ tool: 'Skill', failed: null }, { tool: 'Hairline build', failed: null }]);
            expect(reply.content).toContain('<Frame template="hairline-hairline-create/bench.html"');
            expect(reply.content).not.toContain('```js');
            expect(reply.content).not.toContain('Do you want me to build it?');
        });

        test('a model asks for a skill that is off, and the person turns it on with one press', async () => {
            const owner = null;
            expect(turnOnNamed(owner, 'Turn on Hairline Create')?.id).toBe('hairline-hairline-create');
            expect(turnOnNamed(owner, 'turn on the hairline create skill.')?.id).toBe('hairline-hairline-create');
            expect(turnOnNamed(owner, 'Turn on the lights')).toBeNull();

            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatCalls.length = 0;
            state.toolPlan = [[['open_skill', { skill: 'Hairline Create' }]], [['ask_user', { question: 'Hairline Create would help with this. Turn it on?', choices: ['Turn on Hairline Create', 'Go on without it'] }]]];
            const { events: first } = await send(chat.id, { content: 'Draw an isometric figure of a door swinging open.' });
            expect(state.chatCalls[1].messages.at(-1).content).toMatch(/^Hairline Create is not turned on in this chat\. Ask the user to turn it on: call ask_user/);
            // Asking to turn a skill on may come first; the buttons send the answer.
            expect(first.at(-1).reply.content).toContain('<Button send="Turn on Hairline Create" size="sm">');

            state.chatCalls.length = 0;
            state.toolPlan = [];
            state.chatReply = 'Done.';
            await send(chat.id, { content: 'Turn on Hairline Create' });
            const on = (await get(`/chats/${chat.id}`)).data.chat.skills;
            expect(on).toContain('hairline-hairline-create');
            expect(on).toContain('components');
            const sent = state.chatCalls[0].messages.map((message) => message.content).join('\n');
            expect(sent).toContain('The person turned on Hairline Create. Do their request before it now, with that skill: open it first.');
            expect(state.chatCalls[0].tools.find((tool) => tool.function.name === 'open_skill').function.description).toContain('Hairline Create');
        });

        test('what a skill does with a command, Mollama does itself: the Hairline build shows the figure in the chat', async () => {
            const onDisk = (name) => fs.readFileSync(new URL(`../../server/instructions/library/hairline/hairline-hairline-create/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
            const terrain = onDisk('examples/terrain.js').trim();
            const chat = await readChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'hairline-hairline-create'] });
            state.chatCalls.length = 0;
            state.toolPlan = [
                [['open_skill_file', { skill: 'hairline-hairline-create', file: 'kernel.js', until: 'var HL' }]],
                [['hairline_build', { code: terrain }]],
                [['hairline_build', { code: 'const x = 1;' }]]
            ];
            state.chatReply = 'Here is the terrain.';
            const { events: list } = await send(chat.id, { content: 'draw the terrain' });

            // The function stands in for the skill's own build command, and says so.
            const builder = state.chatCalls[0].tools.find((tool) => tool.function.name === 'hairline_build');
            expect(builder.function.description).toMatch(/^Builds a Hairline figure from your figure file, checks it and shows it to the user in the chat\.\nGive: the plan \(parts\), then the whole figure file/);
            expect(Object.keys(builder.function.parameters.properties)).toEqual(['parts', 'code', 'unfinished']);

            // A file can be read only as far as the instructions ask: here the engine's index, not the code under it.
            const head = state.chatCalls[1].messages.at(-1).content;
            expect(head).toMatch(/^\/\* hairline kernel sha256:/);
            expect(head).toContain('Cam(azDeg, k, S)');
            expect(head).not.toContain('var HL');
            expect(head.length).toBeLessThan(onDisk('kernel.js').length / 2);

            // The figure is put on the skill's own page and shown in the reply; a file that is not a figure builds nothing.
            expect(state.chatCalls[2].messages.at(-1)).toMatchObject({ role: 'tool', content: `Built hairline-terrain.html and showed it to the user in the chat. validate: ok, the figure passes the static checks. It was not opened in a browser here. You cannot see the page from here, so the look has not been done.\n\n${HAIRLINE_GROUND}` });
            expect(state.chatCalls[3].messages.at(-1).content).toMatch(/^FAILED \(attempt 1 of 8\): A figure file ends with hairline\(/);
            const reply = list.at(-1).reply;
            expect(reply.content).toContain(['```component', '<Frame template="hairline-hairline-create/bench.html" height="640px" title="Hairline terrain" palette="ground:background, ink:text, muted:text 65%, line:border, hairline-plate:background, hairline-hi:text, hairline-edge:text 55%, hairline-mid:text 32%, hairline-lo:border">', '<Part name="KERNEL" file="hairline-hairline-create/kernel.js" />', '<Part name="FIGURE">', terrain, '</Part>', '</Frame>', '```'].join('\n'));
            expect(reply.content.match(/<Frame /g)).toHaveLength(1);
            // While each tool runs the person is told what is being done, and told nothing stale once it is over.
            const notes = list.filter((event) => event.type === 'note').map((event) => event.text);
            expect(notes).toEqual(["Reading one of a skill's files…", '', 'Building the figure…', '', 'Building the figure…', '']);
            expect(reply.content.trim().endsWith('Here is the terrain.')).toBe(true);
            expect(reply.steps.map(({ tool, input, failed }) => ({ tool, input, failed: failed || null }))).toEqual([
                { tool: 'Skill file', input: 'kernel.js (Hairline Create)', failed: null },
                { tool: 'Hairline build', input: 'Hairline Create', failed: null },
                { tool: 'Hairline build', input: 'Hairline Create', failed: 'failed' }
            ]);

            // What the reply read through its tools is not counted as part of the chat afterwards.
            const after = (await get(`/chats/${chat.id}`)).data.chat.context;
            expect(after.usedTokens).toBeLessThan(estimateTokens(onDisk('kernel.js')));

            // A chat without the skill has no such function.
            state.chatCalls.length = 0;
            const plain = await newChat({ model: 'qwen2.5-coder:7b' });
            await send(plain.id, { content: 'hello' });
            expect(state.chatCalls[0].tools).toBeUndefined();
        });

        test('with sandboxes set up, the Hairline checks are the kit\'s own scripts run in one; when it cannot start or is slow, the checks kept here are made', async () => {
            const riffle = fs.readFileSync(new URL('../../server/instructions/library/hairline/hairline-hairline-create/examples/riffle.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n').trim();
            const wrong = riffle.replace(/\bhairline\s*\(\s*\{(?![\s\S]*\bhairline\s*\(\s*\{)/, (found) => `setTimeout(() => {}, 10);\n${found}`);
            const uploads = [];
            const ended = [];
            let probe = null;
            let mode = 'faulty';
            let finishSlow = () => {};
            process.env.SANDBOX_API_KEY = 'rnd_test';
            process.env.SANDBOX_WORKSPACE_ID = 'tea-test';
            process.env.SANDBOX_SNAPSHOT = 'mollama-skills';
            setSandboxClient({
                create: async () => {
                    if (mode === 'down') throw new Error('quota reached');
                    return { id: 'sbx-hairline', status: 'running' };
                },
                exec: async (id, line) => {
                    let events = [{ type: 'exit', exit_code: 0 }];
                    if (line.includes('timeout')) {
                        if (mode === 'slow') await new Promise((resolve) => { finishSlow = resolve; });
                        events = mode === 'clean'
                            ? [{ type: 'output', stream: 'stdout', data: `ok page.html: kernel and bench intact, and the figure passes the static checks.\nPROBE ${probe ? JSON.stringify(probe) : 'none'}\n` }, { type: 'exit', exit_code: 0 }]
                            : [{ type: 'output', stream: 'stderr', data: 'spin: said by the kit in the sandbox only.\n1 to fix in page.html\n' }, { type: 'exit', exit_code: 1 }];
                    }
                    return (async function* () { yield* events; })();
                },
                upload: async (id, where, data) => { uploads.push({ where, data: Buffer.from(data).toString() }); },
                download: async () => ({ data: Buffer.from('') }),
                terminate: async (id) => { ended.push(id); }
            });
            setHairlineWait(300);
            try {
                const build = async (code) => {
                    const chat = await readChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'hairline-hairline-create'] });
                    state.chatCalls.length = 0;
                    state.toolPlan = [[['hairline_build', { code }]]];
                    await send(chat.id, { content: 'draw it' });
                    return state.chatCalls[1].messages.at(-1).content;
                };

                // The figure goes in as figure.js; build.mjs puts it on the bench and validate.mjs checks the page, both
                // from the skill's own folder; what validate prints is what the model is told, and the sandbox goes.
                const told = await build(riffle);
                expect(uploads.find((one) => one.where === '/root/work/figure.js').data).toBe(riffle + '\n');
                const job = uploads.find((one) => one.where === '/root/job/main.sh').data;
                expect(job).toContain('node /root/skills/hairline-create/build.mjs figure.js page.html');
                expect(job).toContain('node /root/skills/hairline-create/validate.mjs page.html');
                expect(ended).toEqual(['sbx-hairline']);
                expect(told).toMatch(/^FAILED \(attempt 1 of 8\): spin: said by the kit in the sandbox only\.\nWHERE: the error names no line\.\nNEXT: Mend it with hairline_change: send only the lines that change, giving their numbers in lines\.\n\nAlso:\nWhat a figure may call/);

                // A page validate passes is shown.
                mode = 'clean';
                expect(await build(riffle)).toMatch(/^Built hairline-riffle\.html and showed it to the user in the chat\. validate: ok, the figure passes the static checks\. It was not opened in a browser here\./);

                // It is opened in the sandbox's browser too. One that runs is said to; one that fails or draws nothing is
                // never shown, however often it is sent, and the person is told why in its place.
                expect(job).toContain('chromium --headless');
                expect(uploads.find((one) => one.where === '/root/work/probe.js').data).toContain('figure-probe');
                probe = { errors: [], drawn: 40, bad: false };
                expect(await build(riffle)).toMatch(/It was opened in a browser, the pointer and the slider were moved, and it ran without errors\./);
                probe = { errors: ['Uncaught TypeError: topY.set is not a function'], drawn: 0, bad: false };
                const chat = await readChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'hairline-hairline-create'] });
                state.chatCalls.length = 0;
                state.toolPlan = [1, 2, 3].map(() => [['hairline_build', { code: `${riffle}\n// ${state.toolPlan.length}${Math.random()}` }]]);
                const { events } = await send(chat.id, { content: 'draw it' });
                expect(state.chatCalls[3].messages.at(-1).content).toMatch(/^FAILED \(attempt 3 of 8\): run: the figure fails when it is opened in a browser: Uncaught TypeError: topY\.set is not a function/);
                // A figure still broken after three builds is sent back to its own plan, not to an example.
                expect(state.chatCalls[3].messages.at(-1).content).toContain('\nNEXT: This is build 3 that does not work. Stop mending it: call hairline_build again with the whole figure written fresh from your plan, every part of it.\n');
                expect(state.chatCalls[3].messages.at(-1).content).not.toMatch(/closest figure|examples\/README\.md/);
                expect(events.at(-1).reply.content).not.toContain('<Frame ');
                expect(events.at(-1).reply.content).toContain('_The figure “riffle” is not shown: it did not work when it was opened._');
                probe = null;

                // A sandbox that cannot start, or is slow, is not waited on: the checks kept here speak instead.
                for (const which of ['down', 'slow']) {
                    mode = which;
                    const local = await build(wrong);
                    expect(local).toMatch(/^FAILED \(attempt 1 of 8\): /);
                    expect(local).toMatch(/clock: rule 07/);
                    expect(local).not.toMatch(/said by the kit in the sandbox only/);
                }
            } finally {
                finishSlow();
                setHairlineWait(null);
                setSandboxClient(null);
                delete process.env.SANDBOX_API_KEY;
                delete process.env.SANDBOX_WORKSPACE_ID;
                delete process.env.SANDBOX_SNAPSHOT;
            }
        });

        test('the Anatomy build runs the model\'s build script beside the skill\'s kit in a sandbox, opens the page it writes and shows it in the app\'s colours', async () => {
            const example = fs.readFileSync(new URL('../../server/instructions/library/anatomy/anatomy-anatomy/examples/dial-indicator/build.mjs', import.meta.url), 'utf8').replace(/\r\n/g, '\n').trim();
            const page = '<!doctype html><html><head><title>Dial</title></head><body class="iso"><g class="iso-solid"></g><g class="iso-solid"></g><g class="iso-solid"></g><path class="iso-line" d="M0 0"/></body></html>';
            const clean = 'PAGE dial-indicator.html\nPROBE {"errors":[],"drawn":362,"bad":false}\nline ends: 0 of 367 ends on 23 lines float\n';
            const uploads = [];
            const ended = [];
            const outs = [];
            let last = null;

            // Without sandboxes nothing can run the script, so the function is not offered.
            const without = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'anatomy-anatomy'] });
            state.chatCalls.length = 0;
            await send(without.id, { content: 'hello' });
            expect((state.chatCalls[0].tools || []).map((tool) => tool.function.name)).not.toContain('anatomy_build');

            process.env.SANDBOX_API_KEY = 'rnd_test';
            process.env.SANDBOX_WORKSPACE_ID = 'tea-test';
            process.env.SANDBOX_SNAPSHOT = 'mollama-skills';
            setSandboxClient({
                create: async () => ({ id: `sbx-${ended.length + 1}`, status: 'running' }),
                exec: async (id, line) => {
                    let events = [{ type: 'exit', exit_code: 0 }];
                    if (line.includes('timeout')) {
                        last = outs.shift() || { out: clean };
                        events = [{ type: 'output', stream: 'stdout', data: last.out }, { type: 'exit', exit_code: last.exit || 0 }];
                    } else if (line.startsWith('cd /root/work && find')) {
                        events = [{ type: 'output', stream: 'stdout', data: last?.exit ? '' : 'page.html\n' }, { type: 'exit', exit_code: 0 }];
                    }
                    return (async function* () { yield* events; })();
                },
                upload: async (id, where, data) => { uploads.push({ where, data: Buffer.from(data).toString() }); },
                download: async () => ({ data: Buffer.from(page) }),
                terminate: async (id) => { ended.push(id); }
            });
            try {
                const chat = await readChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'anatomy-anatomy'] });
                const turn = async (plan) => {
                    state.chatCalls.length = 0;
                    state.toolPlan = plan.map((call) => [call]);
                    const { events } = await send(chat.id, { content: 'draw it' });
                    return { told: plan.map((call, at) => state.chatCalls[at + 1].messages.at(-1).content), reply: events.at(-1).reply.content };
                };

                // The script goes into the skill's own examples folder, so it imports the kit as the examples do, and
                // the page it writes is opened in the browser and given the skill's own line check.
                const first = await turn([['anatomy_build', { code: example }]]);
                expect(state.chatCalls[0].tools.map((tool) => tool.function.name)).toEqual(expect.arrayContaining(['anatomy_build', 'anatomy_change']));
                expect(uploads.find((one) => one.where === '/root/work/build.mjs').data).toBe(example + '\n');
                const job = uploads.find((one) => one.where === '/root/job/main.sh').data;
                expect(job).toContain('there=$home/examples/figure');
                expect(job).toContain('node build.mjs');
                expect(job).toContain('chromium --headless');
                expect(job).toContain('node $home/scripts/lines.mjs page.html');
                expect(ended).toEqual(['sbx-1']);
                expect(first.told[0]).toBe('Built dial-indicator.html and showed it to the user in the chat, in the app\'s colours. It draws 3 solids and 1 lines. It was opened in a browser, the pointer was moved across it, and it ran without errors. The line check found no floating ends. You cannot see the page from here, so the close-ups the skill asks for have not been done.');
                // The page is shown whole, with the kit's tones worked out from the app's theme.
                expect(first.reply.match(/<Frame height="560px" title="Anatomy dial-indicator">/g)).toHaveLength(1);
                expect(first.reply).toContain('--anatomy-paper:var(--app-surface,light-dark(#fbfbfa,#131313));');
                expect(first.reply).toContain('<g class="iso-solid">');

                // A figure drawn without the kit is not run at all.
                const sent = uploads.length;
                const flat = await turn([['anatomy_build', { code: 'import fs from "node:fs";\nfs.writeFileSync("page.html", "<svg></svg>");' }]]);
                expect(flat.told[0]).toMatch(/^FAILED \(attempt 1 of 8\): An Anatomy figure is drawn with the skill's kit\./);
                expect(uploads).toHaveLength(sent);

                // A script that fails says where, without the sandbox's own paths, and what the kit has; it is mended
                // by sending only what changes, and the mended script is what runs.
                outs.push({ exit: 3, out: 'BUILD 1\nfile:///root/skills/anatomy/examples/figure/build.mjs:62\n  out.push(S(k.slab(PLATE)));\n\nTypeError: k.slab is not a function\n    at plate (file:///root/skills/anatomy/examples/figure/build.mjs:62:16)\n    at ModuleJob.run (node:internal/modules/esm/module_job:569:25)\n\nNode.js v22.11.0\n' });
                const mended = await turn([['anatomy_build', { code: example }], ['anatomy_change', { change: [{ find: 'const WIDTH = 600;', replace: 'const WIDTH = 640;' }] }]]);
                expect(mended.told[0]).toMatch(/^FAILED \(attempt 1 of 8\): TypeError: k\.slab is not a function\nWHERE: [^]*\nNEXT: Mend it with anatomy_change[^]*\nAlso:\nbuild\.mjs:62\n {2}out\.push\(S\(k\.slab\(PLATE\)\)\);\n\n {4}at plate \(build\.mjs:62:16\)\n/);
                expect(mended.told[0]).toContain('k.slab does not exist. Use slabOf');
                expect(mended.told[0]).toContain('slabOf');
                expect(mended.told[0]).not.toMatch(/ModuleJob|Node\.js v/);
                expect(mended.told[1]).toMatch(/^Built dial-indicator\.html and showed it/);
                expect(uploads.filter((one) => one.where === '/root/work/build.mjs').at(-1).data).toContain('const WIDTH = 640;');
                expect(mended.reply.match(/<Frame /g)).toHaveLength(1);

                // Each failed build is told every name the kit does not have, what to call instead and how, every time.
                const made = `import * as k from "../../kit/iso-kit.mjs";\nconst base = k.box([40, 20, 8]);\nconst page = k.lathe(base);\nk.slabOf([1, 2], 3);`;
                const guessed = (line, what) => `BUILD 1\nfile:///root/skills/anatomy/examples/figure/build.mjs:${line}\nTypeError: ${what}\n    at file:///root/skills/anatomy/examples/figure/build.mjs:${line}:16\n`;
                outs.push({ exit: 3, out: guessed(2, 'k.box is not a function') }, { exit: 3, out: guessed(2, 'k.box is not a function') });
                const names = await turn([['anatomy_build', { code: made }], ['anatomy_build', { code: `${made}\n// again` }]]);
                for (const told of names.told) {
                    expect(told).toContain('k.box does not exist. Use slabOf or extrude.');
                    expect(told).toContain('k.lathe does not exist. lathe is in kit/lathe.mjs.');
                    expect(told).toContain('- slabOf(plan, z, h, P, steps = 8, bevel = 0): A rounded box.');
                }
                // The kit's whole list comes once in a reply; the names and how to call them come every time.
                expect(names.told[0]).toMatch(/All that kit\/iso-kit\.mjs exports \(nothing else is in it\): [\s\S]*solidSvg\(paths, \{ tone = "hi"/);
                expect(names.told[1]).not.toContain('All that kit');
                // Every failed script is told where: the lines its error names and the lines that hold the name.
                expect(names.told[0]).toMatch(/\nWHERE: the lines it names, as they are now:\n {3}1: import \* as k[^\n]*\n {3}2: const base = k\.box\(\[40, 20, 8\]\);/);
                // A function called wrongly is given with its arguments and without the whole list, and so is one on the
                // line a value that is not a number came from.
                expect(kitHelp('import * as k from "../../kit/iso-kit.mjs";\nk.slabOf([1, 2], 3);', 'TypeError: x\n    at cameraOf (kit/iso-kit.mjs:7:1)\n    at build.mjs:2:3')).toBe('\n\nHow to call them:\n- slabOf(plan, z, h, P, steps = 8, bevel = 0): A rounded box.\n- cameraOf(P): The raw sines and cosines.\nA plan is { x, y, w, d, r }, a point is [x, y, z], a floor point is [x, y] and P is what fitProjection returns.');
                expect(kitHelp('import { iso, build } from "../../kit/iso-kit.mjs";\niso.prism(1);', 'TypeError: iso.prism is not a function')).toMatch(/build does not exist\. Use pageHtml or plateHtml or figureSvg\.\niso\.prism does not exist\. Use slabOf or extrude\.\niso is one function of the kit, not the kit/);
                expect(kitHelp('import * as k from "../../kit/iso-kit.mjs";\nsolidSvg(1);', 'ReferenceError: solidSvg is not defined')).toContain('solidSvg is in kit/iso-kit.mjs: write k.solidSvg.');
                // The skill's own examples call nothing it lacks.
                expect(kitHelp(example)).toBe('');

                // A page that fails in the browser is told what the mistake means and where the name is in the script.
                outs.push({ out: 'PAGE dial-indicator.html\nPROBE {"errors":["Uncaught SyntaxError: Identifier \'translateAlong\' has already been declared"],"drawn":0,"bad":false}\nline ends: 0 of 0 ends on 0 lines float\n' });
                const twice = await turn([['anatomy_build', { code: `${example}\n// twice` }], ['anatomy_change', { change: [{ find: 'const WIDTH = 601;', replace: 'const WIDTH = 640;' }] }]]);
                expect(twice.told[0]).toMatch(/^FAILED \(attempt 1 of 8\): run: the figure fails when it is opened in a browser: Uncaught SyntaxError: Identifier 'translateAlong' has already been declared\nWHERE: /);
                expect(twice.told[0]).toContain("translateAlong is one of the kit's functions, and kitScript() already puts every one of them into the page under its own name.");
                expect(twice.told[0]).toMatch(/\nWHERE: the lines it names, as they are now:\n +\d+: [^\n]*translateAlong/);
                // A find text that is not there comes back with the nearest lines, so they need not be asked for.
                expect(twice.told[1]).toMatch(/^FAILED \(attempt 2 of 8\): The find text of change 1 is not in it\.\nWHERE: [^]*\nNEXT: Give the lines it replaces instead \(the script has lines 1 to \d+\), or copy the text exactly\.\n\nAlso:\nThe nearest lines are \d+ to \d+:\n[\s\S]*const WIDTH = 600;/);
                // A change may name lines instead of quoting them; line changes refer to the text before the call.
                expect(applyChanges('a\nb\nc\nd', [{ lines: '2-3', replace: 'B\nC\nX' }])).toEqual({ code: 'a\nB\nC\nX\nd' });
                expect(applyChanges('a\nb\nc\nd', [{ lines: '4', replace: 'D' }, { lines: '1', replace: 'A' }, { find: 'b', replace: 'B2' }])).toEqual({ code: 'A\nB2\nc\nD' });
                expect(applyChanges('a\nb', [{ lines: '3-4', replace: 'x' }]).problem).toBe('The lines of change 1 (3-4) are not lines of it: it has lines 1 to 2. Give the first and last line of the part to replace, joined by a dash.');
                expect(applyChanges('a\nb\nc', [{ lines: '1-2', replace: 'x' }, { lines: '2', replace: 'y' }]).problem).toMatch(/name the same lines/);
                // The same help is given to every skill's script: a Python error keeps to the model's own file.
                expect(scriptHelp('import a\nx = 1\ny = z + 1\nprint(y)', 'Traceback (most recent call last):\n  File "/usr/lib/python3/runpy.py", line 1, in run\n  File "/root/job/main.py", line 3, in <module>\nNameError: name \'z\' is not defined')).toBe('\n\nWhere that is in what you sent (line: text):\n   1: import a\n   2: x = 1\n   3: y = z + 1\n   4: print(y)');
                expect(scriptHelp(example, 'Nothing was built. The build script is too long.')).toBe('');
                const riffle = fs.readFileSync(new URL('../../server/instructions/library/hairline/hairline-hairline-create/examples/riffle.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n').trim();
                expect(kernelHelp(riffle)).toBe('');
                // A kernel name a figure forgot to take from HL is taken for it, in its own HL line; a figure that cannot be read says where.
                expect(takeFromHL('const { Cam } = HL;\nconst f = facing(C);\nconst r = rings(0, 0, 1, 1, 2, 1);')).toMatchObject({ added: ['facing', 'rings'], code: 'const { Cam, facing, rings } = HL;\nconst f = facing(C);\nconst r = rings(0, 0, 1, 1, 2, 1);' });
                expect(takeFromHL(riffle).added).toEqual([]);
                expect(writingFault(riffle)).toBeNull();
                expect(writingFault('hairline({\n  mount() {\n    f(1, 2;\n  }\n});')).toMatch(/^run: the figure cannot be read: missing \) after argument list \(line 3; /);
                // The short worked figures call only what the kernel has.
                for (const name of ['spring-button', 'lever', 'gears', 'slider']) expect(kernelHelp(fs.readFileSync(new URL(`../../server/instructions/library/hairline/hairline-hairline-create/examples/${name}.js`, import.meta.url), 'utf8'))).toBe('');
                expect(kernelHelp(riffle.replace('} = HL', ', registerTick } = HL'))).toMatch(/^\n\nregisterTick is not in HL\. The nearest is:\n- register\(stage, tick\): /);

                // With little room a model is offered a skill's own functions and files only once it has opened it.
                const small = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'anatomy-anatomy', 'hairline-hairline-create'], options: { num_ctx: 16384 } });
                const offeredAt = (at) => state.chatCalls[at].tools.map((tool) => tool.function.name);
                state.chatCalls.length = 0;
                state.toolPlan = [[['open_skill', { skill: 'Anatomy' }]], [['hairline_build', { code: riffle }]]];
                await send(small.id, { content: 'draw it' });
                // (The functions of every chat are taken off what a test sees; what was really offered is in toolsSeen.)
                expect(offeredAt(0)).toEqual(['open_skill']);
                expect(state.toolsSeen.at(-3).map((tool) => tool.function.name)).toEqual(expect.arrayContaining(['open_component', 'open_skill', 'ask_user', 'save_note', 'compress_context']));
                for (const later of ['anatomy_build', 'anatomy_change', 'hairline_build', 'run_program', 'change_program', 'open_skill_file']) expect(offeredAt(0)).not.toContain(later);
                expect(state.chatCalls[0].tools.find((tool) => tool.function.name === 'open_skill').function.description).toContain('A skill\'s own functions and files are given to you when you open it.');
                expect(offeredAt(1)).toEqual(expect.arrayContaining(['anatomy_build', 'anatomy_change', 'open_skill_file']));
                for (const other of ['hairline_build', 'run_program', 'change_program']) expect(offeredAt(1)).not.toContain(other);
                expect(state.chatCalls[1].messages.at(-1).content).toContain('YOU NOW HAVE this skill\'s own functions: open_skill_file, anatomy_build, anatomy_change.');
                // Its files only, and never the skill's own tests.
                const itsFiles = state.chatCalls[1].tools.find((tool) => tool.function.name === 'open_skill_file').function;
                expect(itsFiles.parameters.properties.skill.enum).toEqual(['anatomy-anatomy']);
                expect(itsFiles.description).toContain('examples/dial-indicator/build.mjs');
                expect(itsFiles.description).not.toMatch(/\.test\.mjs|hairline-hairline-create/);
                // A function that is not offered yet still runs when it is called.
                expect(state.chatCalls[2].messages.at(-1).content).not.toMatch(/There is no function called/);
                // The next reply of the chat starts with what the opened skill brought.
                state.chatCalls.length = 0;
                state.toolPlan = [];
                await send(small.id, { content: 'and again' });
                // Calling Hairline's build before reading it opened Hairline, so its functions come too.
                expect(offeredAt(0)).toEqual(expect.arrayContaining(['anatomy_build', 'anatomy_change', 'open_skill_file', 'hairline_build']));

                // A floating line goes back once and is shown the second time with what is left.
                const floating = 'PAGE dial-indicator.html\nPROBE {"errors":[],"drawn":362,"bad":false}\nline ends: 1 of 367 ends on 23 lines float\n  needle  end  nothing nearby\nconsole: clean\n';
                // Cut off for want of room: what there is stays and the model goes on from it, in parts if it likes.
                const at = example.indexOf('\n', Math.floor(example.length / 2)) + 1;
                const cutOff = JSON.stringify({ code: example.slice(0, at + 5) }).slice(0, -2);
                state.chatCalls.length = 0;
                const rest = example.slice(at);
                const middle = rest.indexOf('\n', Math.floor(rest.length / 2)) + 1;
                state.toolPlan = [{ cut: { name: 'anatomy_build', text: cutOff } }, [['anatomy_change', { add: rest.slice(0, middle), unfinished: true }]], [['anatomy_change', { add: rest.slice(middle) }]]];
                uploads.length = 0;
                const parts = (await send(chat.id, { content: 'draw it' })).events.at(-1).reply;
                expect(state.chatCalls[1].messages.at(-1).content).toMatch(/It is kept as far as you got: \d+ lines, ending with[\s\S]*Do not write it again\. Go on with anatomy_change: put what comes next in add, with unfinished set until the last part\.$/);
                expect(state.chatCalls[2].messages.at(-1).content).toMatch(/^Kept, not built yet: \d+ lines so far\. Go on with add in anatomy_change/);
                expect(parts.steps.map((step) => step.failed)).toEqual([null, null, null]);
                expect(uploads.filter((one) => one.where === '/root/work/build.mjs').map((one) => one.data.replace(/\s+/g, ' ').trim())).toEqual([example.replace(/\s+/g, ' ').trim()]);

                outs.push({ out: floating }, { out: floating });
                const loose = await turn([['anatomy_build', { code: example }], ['anatomy_build', { code: `${example}\n// again` }]]);
                expect(loose.told[0]).toMatch(/^FAILED \(attempt 1 of 8\): lines: line ends: 1 of 367 ends on 23 lines float\n[^]*\nAlso:\n {2}needle {2}end {2}nothing nearby\nEvery line ends on a stroke/);
                expect(loose.told[1]).toMatch(/^Built dial-indicator\.html and showed it to the user in the chat, with 1 still to fix:\nlines: /);

                // A value that is not a number is named with where it is drawn and the line that drew it.
                outs.push({ out: 'PAGE dial-indicator.html\nWHERE build.mjs:62 at plate (build.mjs:62:16) Error: drawn at NaN\nPROBE {"errors":[],"drawn":362,"bad":2,"lost":["<path class=\\"iso-line\\" d=\\"MNaN 4\\">"]}\nline ends: 0 of 367 ends on 23 lines float\n' });
                const lost = await turn([['anatomy_build', { code: `${example}\n// lost` }]]);
                expect(lost.told[0]).toMatch(/^FAILED \(attempt 1 of 8\): run: 2 things are drawn at NaN, undefined or Infinity: <path class="iso-line" d="MNaN 4">\.\n[^]*\nAlso:\nwhere: build\.mjs:62 at plate \(build\.mjs:62:16\) Error: drawn at NaN/);

                // A page that fails when it is opened is never shown, and the person is told so in its place.
                const failing = { out: 'PAGE dial-indicator.html\nPROBE {"errors":["Uncaught TypeError: needle.nope is undefined"],"drawn":362,"bad":false}\n' };
                outs.push(failing, failing);
                const broken = await turn([['anatomy_build', { code: `${example}\n// one` }], ['anatomy_build', { code: `${example}\n// two` }]]);
                expect(broken.told[1]).toMatch(/^FAILED \(attempt 2 of 8\): run: the figure fails when it is opened in a browser: Uncaught TypeError: needle\.nope is undefined/);
                expect(broken.reply).not.toContain('<Frame ');
                expect(broken.reply).toContain('_The figure “dial-indicator” is not shown: it did not work when it was opened._');

                // The mend loop in a reply: each failure says FAILED, WHERE and NEXT with its attempt and ends with the
                // request; a change that leaves the same error is told so; after five the change is refused and the model
                // writes the script again; at eight the figure is not built again in that reply.
                setToolCallLimit(null);
                const sentBefore = uploads.filter((one) => one.where === '/root/work/build.mjs').length;
                for (let run = 0; run < 8; run += 1) outs.push({ exit: 3, out: guessed(2, 'k.box is not a function') });
                const change = (n) => ['anatomy_change', { change: [{ lines: '4', replace: `k.slabOf([1, 2], ${n});` }] }];
                const looping = await turn([['anatomy_build', { code: `${made}\n// loop` }], change(11), change(12), change(13), change(14), change(15), ['anatomy_build', { code: `${made}\n// fresh` }], change(16), ['anatomy_build', { code: `${made}\n// more` }], ['anatomy_build', { code: `${made}\n// last` }]]);
                expect(uploads.filter((one) => one.where === '/root/work/build.mjs').length - sentBefore).toBe(8);
                expect(looping.told[0]).toMatch(/^FAILED \(attempt 1 of 8\): TypeError: k\.box is not a function\nWHERE: the lines it names, as they are now:\n {3}1: import \* as k[^\n]*\n {3}2: const base = k\.box\(\[40, 20, 8\]\);[^]*\nNEXT: Mend it with anatomy_change: change only the lines named above, giving their numbers in lines\.\n\nAlso:\n/);
                expect(looping.told[0]).toContain('k.box does not exist. Use slabOf or extrude.');
                expect(looping.told[0]).toMatch(/The user's request, which you are still working on:\ndraw it\n\nDo the NEXT step above now\.$/);
                expect(looping.told[1]).toContain('WHERE: your change did not fix it: the same error came back. The lines you changed now read:\n   4: k.slabOf([1, 2], 11);');
                expect(looping.told[4]).toMatch(/^FAILED \(attempt 5 of 8\)[^]*\nNEXT: Call anatomy_build again with the whole script written fresh from your plan, every part of it\./);
                expect(looping.told[5]).toMatch(/^FAILED: not run\. Your changes have not fixed this error in 5 tries/);
                expect(looping.told[6]).toMatch(/^FAILED \(attempt 6 of 8\)/);
                // A script written fresh that fails the same way may be changed once, then is sent back to its plan again.
                expect(looping.told[7]).toMatch(/^FAILED \(attempt 7 of 8\)[^]*\nNEXT: Call anatomy_build again with the whole script written fresh/);
                expect(looping.told[8]).toMatch(/^FAILED \(attempt 8 of 8\)[^]*\nNEXT: Stop building it\. Tell the user plainly what failed/);
                expect(looping.told[9]).toMatch(/^FAILED: not run\. Building this has failed 8 times in this reply/);
            } finally {
                state.toolPlan = [];
                setSandboxClient(null);
                // These builds are many calls for one test person: the hourly count starts again for the tests after.
                setToolCallLimit(null);
                delete process.env.SANDBOX_API_KEY;
                delete process.env.SANDBOX_WORKSPACE_ID;
                delete process.env.SANDBOX_SNAPSHOT;
            }
        });

        test('CadSmith scripts are run on the chat\'s computer, measured, shown in the 3D viewer and offered for saving; a drawing is read for Hairline; an office file is checked', async () => {
            const facts = (models, more = {}) => `CAD ${JSON.stringify({ status: null, models, parts: 0, preview: 'cad-preview.obj', note: '', ...more })}\n`;
            const solid = { file: 'bracket.stl', triangles: 3080, bodies: 1, size: [80, 40, 36], watertight: true, volume: 25859.571 };
            const obj = ['v 0 0 0', 'v 1 0 0', 'v 0 1 0', ...Array.from({ length: 700 }, (unused, at) => `v ${at} 0 1`), 'f 1 2 3'].join('\n');
            const script = 'from build123d import *\nwidth = 40\nresult = Box(80, width, 6)\nexport_step(result, "./output/bracket.step")\nexport_stl(result, "./output/bracket.stl")';
            const uploads = [];
            const made = [];
            const outs = [];
            let last = null;
            process.env.SANDBOX_API_KEY = 'rnd_test';
            process.env.SANDBOX_WORKSPACE_ID = 'tea-test';
            process.env.SANDBOX_SNAPSHOT = 'mollama-skills';
            setSandboxClient({
                create: async (options) => { made.push(options); return { id: `sbx-${made.length}`, status: 'running' }; },
                exec: async (id, line) => {
                    let events = [{ type: 'exit', exit_code: 0 }];
                    if (line.includes('timeout')) {
                        last = outs.shift() || { out: '' };
                        events = [{ type: 'output', stream: 'stdout', data: last.out || '' }, ...(last.err ? [{ type: 'output', stream: 'stderr', data: last.err }] : []), { type: 'exit', exit_code: last.exit || 0 }];
                    } else if (line.startsWith('cd /root/work && find')) {
                        events = [{ type: 'output', stream: 'stdout', data: (last?.files || []).map((one) => `${one}\n`).join('') }, { type: 'exit', exit_code: 0 }];
                    }
                    return (async function* () { yield* events; })();
                },
                upload: async (id, where, data) => { uploads.push({ id, where, data: Buffer.from(data).toString() }); },
                download: async (id, where) => ({ data: Buffer.from(where.endsWith('cad-preview.obj') ? obj : `content of ${where}`) }),
                terminate: async () => {}
            });
            setFilesFetch(fakeFilesystemOne);
            try {
                const turn = async (chat, plan) => {
                    state.chatCalls.length = 0;
                    state.toolPlan = plan.map((call) => [call]);
                    const { events } = await send(chat.id, { content: 'make it' });
                    return { told: plan.map((call, at) => state.chatCalls[at + 1].messages.at(-1).content), reply: events.at(-1).reply.content, events, tools: state.chatCalls[0].tools.map((tool) => tool.function.name) };
                };
                const built = ['cad-preview.obj', 'output/bracket.py', 'output/bracket.step', 'output/bracket.stl'];

                // With plans on: the first build is asked what it builds; a part of the plan with nothing named for it in
                // the script is said once; the model's size and pieces are measured against the plan; and the views of it
                // come back as text, and as a picture to a model that can see.
                setBuildPlans(true);
                try {
                    const planned = await readChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'cadsmith-make-model'] });
                    const clamp = 'from build123d import *\n# band around the pipe\nband = Box(40, 15, 3)\nresult = band\nexport_step(result, "./output/clamp.step")\nexport_stl(result, "./output/clamp.stl")';
                    outs.push({ out: facts([{ file: 'clamp.stl', triangles: 12, bodies: 2, size: [40, 15, 3], watertight: true, volume: 1800 }], { views: 'Front, seen from -y (x across, z up):\n####' }), files: ['cad-preview.obj', 'cad-views.png', 'output/clamp.py', 'output/clamp.step', 'output/clamp.stl'] });
                    const asked = await turn(planned, [['cad_build', { code: clamp, name: 'clamp' }], ['cad_build', { code: clamp, name: 'clamp', parts: 'band: half ring, 31 across, 3 thick\near: 10 × 15 × 3, each side, with a bolt hole', size: '62 × 15 × 19', pieces: 1 }], ['cad_build', { code: `${clamp}\n# ear`, name: 'clamp' }]]);
                    expect(asked.told[0]).toMatch(/^FAILED \(attempt 1 of 8\): Nothing was built yet: first say what you are building\.\nWHERE: the error names no line\.\nNEXT: Call this again with parts/);
                    expect(asked.told[1]).toMatch(/^FAILED \(attempt 2 of 8\): Nothing was built: your plan names "ear", but nothing in the script is named for it\./);
                    expect(asked.told[2]).toMatch(/^FAILED \(attempt 3 of 8\): It measures 40 × 15 × 3 but the plan says about 62 × 15 × 19/);
                    expect(asked.told[2]).toContain('It is 2 separate pieces, but the plan says one: parts that should be joined do not touch');
                    expect(asked.told[2]).toContain('What it looks like (# nearest, + middle, . farthest');
                    expect(asked.told[2]).toContain('Front, seen from -y (x across, z up):\n####');
                    expect(asked.told[2]).toContain('This model cannot see pictures, so they were not sent.');
                    // The plan may be what is wrong: the fault says so, and cad_change takes a corrected plan alone.
                    expect(asked.told[2]).toContain(PLAN_MAY_BE_WRONG);
                    const clampFiles = ['cad-preview.obj', 'output/clamp.py', 'output/clamp.step', 'output/clamp.stl'];
                    const flat = { file: 'clamp.stl', triangles: 12, bodies: 2, size: [40, 15, 3], watertight: true, volume: 1800 };
                    // A reply that says it matches while the last build did not is sent back once.
                    outs.push({ out: facts([flat]), files: clampFiles });
                    state.chatCalls.length = 0;
                    state.toolPlan = [[['cad_change', { change: [{ find: '# ear', replace: '# ear, both sides' }] }]], { said: 'Here is the clamp. It matches the plan exactly.' }];
                    const claimed = await send(planned.id, { content: 'make it' });
                    expect(claimed.events.at(-1).reply.steps.map((step) => step.input)).toContain('Said it matches when it does not: matches the plan');
                    expect(state.chatCalls.at(-1).messages.at(-1).content).toMatch(/^You wrote "matches the plan", but the last build did not match its plan: It measures 40 × 15 × 3 but the plan says about 62 × 15 × 19.* Write your answer again: tell the user plainly what was built and what is still wrong/);
                    outs.push({ out: facts([flat]), files: clampFiles });
                    const fixed = await turn(planned, [['cad_change', { size: '40 × 15 × 3', pieces: '2 pieces' }]]);
                    expect(fixed.told[0]).toMatch(/^Built clamp and showed it to the user in the chat's 3D viewer\./);
                    expect(fixed.told[0]).toMatch(/\n\nMeasured:\nclamp\.stl: 2 separate bodies, 40 × 15 × 3 \(x × y × z\), volume 1,800, watertight, 12 triangles\.\nTell the user what was built from these numbers\. The size check passed and so did the pieces, so you may say it matches the plan\.$/);
                } finally {
                    setBuildPlans();
                }

                // Two CadSmith skills on: their shared functions are offered once each.
                const chat = await readChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'cadsmith-make-model', 'cadsmith-edit-model'] });
                outs.push({ out: `bracket volume 25859.4\n${facts([solid])}`, files: built });
                const first = await turn(chat, [['cad_build', { code: script, name: 'Bracket.py' }]]);
                expect(first.tools.filter((name) => name === 'cad_build')).toHaveLength(1);
                expect(first.tools).toEqual(expect.arrayContaining(['cad_change', 'cad_export']));
                // The script goes to the chat's own computer under its name, with the driver that runs and measures it.
                expect(uploads.find((one) => one.where === '/root/work/bracket.py').data).toBe(script + '\n');
                const driver = uploads.filter((one) => one.where === '/root/job/main.py').at(-1).data;
                expect(driver).toContain('NAME = "bracket"');
                expect(driver).toContain('MODE = "model"');
                expect(driver).toContain('runpy.run_path(src, run_name=\'__main__\')');
                expect(first.told[0]).toMatch(/^Built bracket and showed it to the user in the chat's 3D viewer\.\n\nIt printed:\nbracket volume 25859\.4\n\nIt made bracket\.py, bracket\.step, bracket\.stl\. The user is being asked whether to save them in \/.*CadSmith/);
                // It ends with what was measured, and with no plan it may not be said to match one.
                expect(first.told[0]).toMatch(/\n\nMeasured:\nbracket\.stl: 1 body, 80 × 40 × 36 \(x × y × z\), volume 25,859\.57, watertight, 3,080 triangles\.\nTell the user what was built from these numbers\. Nothing checked it against a plan, so do not say it matches one\.$/);
                expect(first.reply).toContain('```component\n<Model3D format="obj" fileName="bracket.obj">\nv 0 0 0\nv 1 0 0\nv 0 1 0\n');
                expect(first.reply).toContain('\nf 1 2 3\n</Model3D>\n```');
                expect(first.events.find((event) => event.type === 'toolSave').save.names).toEqual(['bracket.py', 'bracket.step', 'bracket.stl']);

                // A script that fails says why and is mended by sending only what changes; the newer model takes the
                // older one's place, and the same computer is used again.
                outs.push({ exit: 1, out: '', err: 'Traceback (most recent call last):\n  File "output/bracket.py", line 3, in <module>\nValueError: Failed creating a fillet with radius of 4' }, { out: facts([{ ...solid, size: [80, 50, 36] }]), files: built });
                const mended = await turn(chat, [['cad_build', { code: script.replace('Box(80, width, 6)', 'fillet(Box(80, width, 6).edges(), 4)'), name: 'bracket' }], ['cad_change', { change: [{ find: 'width = 40', replace: 'width = 50' }, { find: 'fillet(Box(80, width, 6).edges(), 4)', replace: 'Box(80, width, 6)' }] }]]);
                expect(mended.told[0]).toMatch(/^FAILED \(attempt 1 of 8\): ValueError: Failed creating a fillet with radius of 4\nWHERE: the lines it names, as they are now:\n {3}1: from build123d import \*\n[^]*\n {3}3: result = fillet\(Box\(80, width, 6\)\.edges\(\), 4\)\n[^]*\nNEXT: Mend it with cad_change: change only the lines named above, giving their numbers in lines\.\n\nAlso:\nErrors:\nTraceback \(most recent call last\):\n {2}File "output\/bracket\.py", line 3, in <module>\n/);
                expect(mended.told[1]).toMatch(/^Built bracket and showed it [\s\S]*\nMeasured:\nbracket\.stl: 1 body, 80 × 50 × 36/);
                expect(uploads.filter((one) => one.where === '/root/work/bracket.py').at(-1).data).toContain('width = 50');
                expect(mended.reply.match(/<Model3D /g)).toHaveLength(1);
                // The planned chat above has a computer of its own.
                expect(made).toHaveLength(2);

                // A model with open edges goes back once with its measurements, and is shown the second time.
                const open = { ...solid, watertight: false, volume: null, bodies: 2 };
                outs.push({ out: facts([open]), files: built }, { out: facts([open]), files: built });
                const leaky = await turn(chat, [['cad_build', { code: script, name: 'bracket' }], ['cad_build', { code: `${script}\n# again`, name: 'bracket' }]]);
                expect(leaky.told[0]).toMatch(/^FAILED \(attempt 1 of 8\): bracket\.stl is not watertight: .*\n[^]*\nAlso:\nbracket\.stl: 2 separate bodies, 80 × 40 × 36 \(x × y × z\), no volume, because it is NOT watertight, 3,080 triangles\./);
                expect(leaky.told[1]).toMatch(/^Built bracket and showed it to the user in the chat's 3D viewer, with 1 still to fix\./);

                // A script that is not a CAD script is not run, and one that exports nothing shows nothing.
                const sent = uploads.length;
                outs.push({ out: facts([], { preview: null }), files: ['output/bracket.py'] });
                const none = await turn(chat, [['cad_build', { code: 'print("a bracket")', name: 'bracket' }], ['cad_build', { code: 'from build123d import *\nresult = Box(1, 1, 1)', name: 'bracket' }]]);
                expect(none.told[0]).toMatch(/^FAILED \(attempt 1 of 8\): A CadSmith model is a build123d or CadQuery script/);
                expect(none.told[1]).toMatch(/^FAILED \(attempt 2 of 8\): Nothing was shown: the script ran but exported no model\. End it with export_step\(result, "\.\/output\/bracket\.step"\) and export_stl\(result, "\.\/output\/bracket\.stl"\)\./);
                expect(uploads.length).toBeGreaterThan(sent);
                // A script that exported somewhere else is told the path it used and the one wanted.
                outs.push({ out: facts([], { preview: null, elsewhere: ['/tmp/out/bracket.stl'] }), files: ['output/bracket.py'] });
                const astray = await turn(chat, [['cad_build', { code: 'from build123d import *\nout_path = "/tmp/out/bracket.stl"\nresult = Box(1, 1, 1)\nexport_stl(result, out_path)', name: 'bracket' }]]);
                expect(astray.told[0]).toMatch(/^FAILED \(attempt 1 of 8\): Nothing was shown: the script exported to \/tmp\/out\/bracket\.stl, which is not where a model is read from\. Export to \.\/output\/bracket\.step and \.\/output\/bracket\.stl instead/);

                // An export to a file outside ./output/ is put there before running, and a script with a block is
                // not changed into one whose indents no longer line up: the lines that change named are shown instead.
                const blocky = 'from build123d import *\nwidth = 40\nwith BuildPart() as part:\n    Box(80, width, 6)\nresult = part.part\nexport_step(result, "bracket")\nexport_stl(result, "bracket.stl")';
                outs.push({ out: facts([solid]), files: built });
                await turn(chat, [['cad_build', { code: blocky, name: 'bracket' }]]);
                expect(uploads.filter((one) => one.where === '/root/work/bracket.py').at(-1).data).toContain('result = part.part\nexport_step(result, "./output/bracket.step")\nexport_stl(result, "./output/bracket.stl")');
                const before = uploads.length;
                const broken = await turn(chat, [['cad_change', { change: [{ lines: '4', replace: 'export_step(result, "./output/bracket.step")' }] }]]);
                expect(broken.told[0]).toMatch(/^FAILED \(attempt 1 of 8\): Nothing was changed or run: after that change line 4 would break the script \(nothing is indented under line 3, which ends with a colon\)\.\n[^]*\nAlso:\nThe script is as it was\. The lines that change named read:\nLines 2 to 6 of 7 \(line: text\):\n {3}2: width = 40\n {3}3: with BuildPart\(\) as part:\n {3}4: {5}Box\(80, width, 6\)/);
                expect(uploads.length).toBe(before);
                expect(indentFault('if a:\n    b = [1,\n2]\nc = 1')).toBeNull();
                expect(indentFault('a = 1\n    b = 2')).toEqual({ line: 2, why: 'it is indented with no block above it' });
                expect(indentFault('if a:\n        b = 1\n    c = 2')).toEqual({ line: 3, why: 'its indent matches no block above it' });
                expect(tidyExports('from build123d import *\nresult = Box(1, 1, 1)', 'cube')).toBe('from build123d import *\nresult = Box(1, 1, 1)\n\nexport_step(result, "./output/cube.step")\nexport_stl(result, "./output/cube.stl")');

                // Another kind of file is made from the model on the same computer and offered too.
                outs.push({ out: 'EXPORTED output/bracket.glb 56312 3080\n', files: ['output/bracket.glb'] });
                const exported = await turn(chat, [['cad_export', { name: 'bracket', format: 'glb' }]]);
                expect(exported.told[0]).toMatch(/^Exported bracket\.glb: 3,080 triangles, 56,312 bytes\.\n\nIt made bracket\.glb\. The user is being asked/);
                expect(uploads.filter((one) => one.where === '/root/job/main.py').at(-1).data).toContain('FORMAT = "glb"');

                // An earlier model in the conversation is sent back to the model as one line.
                state.chatCalls.length = 0;
                state.toolPlan = [];
                await send(chat.id, { content: 'thanks' });
                expect(JSON.stringify(state.chatCalls[0].messages)).not.toContain('v 1 0 0');
                expect(state.chatCalls[0].messages.map((message) => message.content).join('\n')).toMatch(/\[Shown here: "bracket\.obj", a 3D model of [\d,]+ characters, not repeated\.\]/);

                // A mechanism is run with the skill's own command and its summary comes back word for word, without
                // the line that points at a viewer that is not here.
                const moving = await readChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'cadsmith-make-mechanism'] });
                const summary = 'mech four_bar — PASS   4 parts · 3 joints (1 driver, 2 passive)\nΔprev: first run\nview: exported outside <repo>/output · shot: uv run mech shot four_bar\n';
                outs.push({ out: summary + facts([], { status: 0, parts: 4 }), files: ['cad-preview.obj', 'output/four_bar.py', 'output/four_bar.mech/assembly.step', 'output/four_bar.mech/parts/crank.stl', 'output/four_bar.mech/scene.json'] });
                const ran = await turn(moving, [['mech_run', { code: 'from mech import *\ndef build():\n    pass\nrun(build())', name: 'four_bar', params: 'crank=35 gap=0.4 x=$(rm) -rf' }]]);
                expect(ran.tools).toEqual(expect.arrayContaining(['mech_run', 'cad_change']));
                expect(ran.tools).not.toContain('cad_build');
                const runner = uploads.filter((one) => one.where === '/root/job/main.py').at(-1).data;
                expect(runner).toContain('MODE = "mechanism"');
                expect(runner).toContain('PARAMS = ["crank=35","gap=0.4"]');
                expect(runner).toContain('RUN + [src, \'--output-dir\', \'output\', \'--step\']');
                expect(ran.told[0]).toMatch(/^Ran four_bar and showed it to the user in the chat's 3D viewer, 4 parts at the home pose\. The summary:\n\nmech four_bar — PASS {3}4 parts · 3 joints \(1 driver, 2 passive\)\nΔprev: first run\n\nIt made four_bar\.py, four_bar\.mech\/assembly\.step\./);
                expect(ran.told[0]).not.toContain('mech shot');

                // Hairline Adopt is gone: Hairline Create reads the drawing itself, with the skill's own read.mjs.
                expect((await get('/skills')).data.skills.map((skill) => skill.id)).not.toContain('hairline-hairline-adopt');
                const drawing = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'hairline-hairline-create'] });
                outs.push({ out: 'picture /root/work/hairline-source-source.png\ncard /root/work/hairline-source-source.txt\nviewBox 0 0 24 24\n2 shapes\n', files: ['hairline-source-source.png', 'hairline-source-source.txt'] });
                const read = await turn(drawing, [['hairline_read', { svg: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="9"/></svg>' }], ['hairline_read', { svg: 'a circle' }]]);
                expect(uploads.find((one) => one.where === '/root/work/source.svg').data).toContain('<circle');
                expect(uploads.filter((one) => one.where === '/root/job/main.sh').at(-1).data).toBe('node /root/skills/hairline-create/read.mjs source.svg --name source 2>&1');
                expect(read.told[0]).toMatch(/^picture hairline-source-source\.png\ncard hairline-source-source\.txt\nviewBox 0 0 24 24\n2 shapes\n\nThe picture of the drawing is attached\. source\.md says how to read the card\./);
                expect(read.told[1]).toMatch(/^Nothing was read\. Give the SVG as text/);

                // A Word file a program made is checked with its skill's own script on the same computer, and what the
                // script says is added to the result; a fault makes the step one to mend.
                const office = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'anthropic-docx'] });
                outs.push({ out: 'made it\n', files: ['report.docx'] }, { out: '=== 0 0\nAll validations PASSED!\n', files: [] });
                const fine = await turn(office, [['run_program', { language: 'python', code: 'print("made it")' }]]);
                expect(uploads.filter((one) => one.where === '/root/job/main.sh').at(-1).data).toMatch(/docx\.Document\(\)\.save\('\/tmp\/blank\.docx'\).*\nout=\$\(python \/root\/skills\/docx\/scripts\/office\/validate\.py 'report\.docx' --original \/tmp\/blank\.docx 2>&1\); echo "=== 0 \$\?"; echo "\$out" \| tail -c 2500$/);
                expect(fine.told[0]).toMatch(/^The python program finished with exit code 0\.[\s\S]*\n\nreport\.docx, checked with DOCX's scripts\/office\/validate\.py:\nAll validations PASSED!$/);
                outs.push({ out: 'made it\n', files: ['report.docx'] }, { out: '=== 0 1\nword/document.xml: an element is out of order\n', files: [] });
                const faulty = await turn(office, [['run_program', { language: 'python', code: 'print("made it again")' }]]);
                expect(faulty.told[0]).toContain('report.docx, checked with DOCX\'s scripts/office/validate.py: it has faults to fix.\nword/document.xml: an element is out of order');
                expect(faulty.told[0]).toContain('The program is kept. To mend it, send only what changes with change_program.');
                expect(faulty.events.find((event) => event.type === 'toolFailed')).toBeTruthy();
            } finally {
                state.toolPlan = [];
                setSandboxClient(null);
                // These builds are many calls for one test person: the hourly count starts again for the tests after.
                setToolCallLimit(null);
                setFilesFetch(null);
                await releaseSandboxes();
                delete process.env.SANDBOX_API_KEY;
                delete process.env.SANDBOX_WORKSPACE_ID;
                delete process.env.SANDBOX_SNAPSHOT;
            }
        });

        test('the medical skills look things up in public records through this server, and say when a service has nothing or does not answer', async () => {
            const asked = [];
            let answer = () => ({});
            const before = setRemoteTransport({
                lookup: async () => [{ address: '93.184.216.34', family: 4 }],
                request: async (url) => {
                    asked.push(url.href);
                    const given = answer(url);
                    const status = given?.status || 200;
                    const body = typeof given === 'string' ? given : JSON.stringify(given);
                    return { status, headers: { 'content-type': typeof given === 'string' ? 'text/xml' : 'application/json' }, stream: Readable.from([Buffer.from(body)]) };
                }
            });
            const turn = async (skill, plan) => {
                const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', skill] });
                state.chatCalls.length = 0;
                state.toolPlan = plan.map((call) => [call]);
                const { events } = await send(chat.id, { content: 'look it up' });
                return { told: plan.map((call, at) => state.chatCalls[at + 1].messages.at(-1).content), tools: state.chatCalls[0].tools.map((tool) => tool.function.name), events };
            };
            try {
                // PubMed: the search, then the papers it found, with their abstracts.
                answer = (url) => (url.pathname.endsWith('esearch.fcgi') ? { esearchresult: { count: '483', idlist: ['37622681'] } }
                    : '<?xml version="1.0" ?><PubmedArticleSet><PubmedArticle><MedlineCitation><PMID Version="1">37622681</PMID><Article><Journal><JournalIssue><PubDate><Year>2023</Year></PubDate></JournalIssue><Title>The New England journal of medicine</Title></Journal><ArticleTitle>Semaglutide in <i>heart</i> failure &amp; obesity.</ArticleTitle><ELocationID EIdType="doi" ValidYN="Y">10.1056/x</ELocationID><Abstract><AbstractText Label="RESULTS">P&lt;0.001</AbstractText></Abstract><AuthorList><Author><LastName>Kosiborod</LastName><Initials>MN</Initials></Author></AuthorList><PublicationTypeList><PublicationType UI="D1">Randomized Controlled Trial</PublicationType></PublicationTypeList></Article></MedlineCitation></PubmedArticle></PubmedArticleSet>');
                const papers = await turn('medical-pubmed-literature-search', [['pubmed_search', { query: 'semaglutide "heart" failure)', kind: 'randomized controlled trial', from_year: 2020, max: 3 }]]);
                expect(papers.tools).toContain('pubmed_search');
                expect(new URL(asked[0]).searchParams.get('term')).toBe('(semaglutide heart failure) AND "randomized controlled trial"[Publication Type] AND 2020:3000[dp]');
                expect(papers.told[0]).toBe('483 papers match; these are the first 1.\n\nSemaglutide in heart failure & obesity.\nKosiborod MN The New England journal of medicine, 2023. Randomized Controlled Trial.\nPMID 37622681, https://pubmed.ncbi.nlm.nih.gov/37622681/, doi 10.1056/x\nRESULTS: P<0.001');
                expect(papers.events.some((event) => event.type === 'permission')).toBe(false);

                // ClinicalTrials.gov: a search, and one study with who may join.
                const study = { protocolSection: { identificationModule: { nctId: 'NCT06732414', briefTitle: 'A study' }, statusModule: { overallStatus: 'RECRUITING', startDateStruct: { date: '2025-01-28' } }, designModule: { phases: ['PHASE3'], enrollmentInfo: { count: 120 } }, eligibilityModule: { eligibilityCriteria: 'Adults with asthma' }, descriptionModule: { briefSummary: 'It tests.' } } };
                answer = (url) => (url.pathname.endsWith('/studies') ? { totalCount: 376, studies: [study] } : study);
                asked.length = 0;
                const trials = await turn('medical-clinical-trials-search', [['trials_search', { condition: 'asthma', status: 'recruiting', phase: '3' }], ['trials_search', { nct_id: 'nct06732414' }]]);
                expect(Object.fromEntries(new URL(asked[0]).searchParams)).toMatchObject({ 'query.cond': 'asthma', 'filter.overallStatus': 'RECRUITING', 'filter.advanced': 'AREA[Phase]PHASE3', pageSize: '6' });
                expect(trials.told[0]).toMatch(/^376 studies match; these are the first 1\.\n\nNCT06732414: A study, https:\/\/clinicaltrials\.gov\/study\/NCT06732414\nrecruiting; phase 3; 120 people; from 2025-01-28\nIt tests\.$/);
                expect(asked[1]).toBe('https://clinicaltrials.gov/api/v2/studies/NCT06732414?format=json');
                expect(trials.told[1]).toContain('Who may join: Adults with asthma');

                // openFDA: a part of the label, and counts of reports that are not taken for rates.
                answer = (url) => (url.searchParams.get('count') === 'openfda.generic_name.exact' ? { results: [{ term: 'WARFARIN AND ASPIRIN', count: 90 }, { term: 'WARFARIN', count: 40 }] } : url.pathname.includes('label') ? { results: [{ effective_time: '20260101', openfda: { brand_name: ['COUMADIN'], generic_name: ['WARFARIN'] }, drug_interactions: ['Aspirin raises the risk of bleeding.'] }] } : { results: [{ term: 'DYSPNOEA', count: 8609 }] });
                asked.length = 0;
                const drug = await turn('medical-drug-interaction-checker', [['drug_facts', { drug: 'warfarin"', about: 'interactions' }], ['drug_facts', { drug: 'warfarin', about: 'reports' }]]);
                // The drug by itself is read, not a combination that holds it.
                expect(new URL(asked[0]).searchParams.get('search')).toBe('(openfda.generic_name:"warfarin" OR openfda.brand_name:"warfarin")');
                expect(new URL(asked[1]).searchParams.get('search')).toBe('(openfda.generic_name:"warfarin" OR openfda.brand_name:"warfarin") AND openfda.generic_name.exact:"WARFARIN"');
                expect(drug.told[0]).toBe('The label of COUMADIN, WARFARIN, effective 20260101:\n\nCombinations with warfarin have labels of their own, which this is not.\n\nDRUG INTERACTIONS\nAspirin raises the risk of bleeding.\n\nA label lists the interactions its makers chose to list: a drug not named here may still interact. Never say two drugs are safe together because one is not named; say what is commonly known (two drugs that both raise bleeding risk, for example), and that a pharmacist or doctor decides.\n\nFrom openFDA, whose data is not checked for use in care: say so, and that a pharmacist or doctor decides. Other forms and strengths of a drug have labels of their own.');
                expect(drug.told[1]).toMatch(/does not show that the drug caused it, and the counts are not rates\):\n- dyspnoea: 8,609/);

                // Only a combination on record: it is read, and said to be one.
                answer = (url) => (url.searchParams.get('count') ? { results: [{ term: 'SITAGLIPTIN AND METFORMIN', count: 9 }] } : { results: [{ openfda: { generic_name: ['SITAGLIPTIN AND METFORMIN'] }, indications_and_usage: ['For diabetes.'] }] });
                expect((await turn('medical-fda-drug-information', [['drug_facts', { drug: 'janumet', about: 'uses' }]])).told[0]).toContain('janumet is a combination: sitagliptin and metformin.');
                expect((await turn('medical-fda-drug-information', [['drug_facts', { drug: 'metformin', about: 'uses' }]])).told[0]).toContain('This is the label of a combination (sitagliptin and metformin), not of metformin alone: its doses are not metformin\'s.');

                // ICD-10 codes and Medicare spending.
                answer = (url) => (url.host === 'data.cms.gov' ? [{ Brnd_Name: 'Ozempic', Gnrc_Name: 'Semaglutide', Mftr_Name: 'Overall', Tot_Spndng_2024: '12970296347', Tot_Clms_2024: '10417182', Tot_Benes_2024: '1952637', Avg_Spnd_Per_Clm_2024: '1245.08' }, { Brnd_Name: 'Ozempic', Mftr_Name: 'Novo' }] : [19, ['J45.998'], null, [['J45.998', 'Other asthma']]]);
                expect((await turn('medical-icd10-code-lookup', [['icd10_lookup', { terms: 'asthma' }]])).told[0]).toBe('19 codes match; these are the first 1.\n- J45.998: Other asthma');
                expect((await turn('medical-medicare-drug-stats', [['medicare_drug_spending', { drug: 'ozempic' }]])).told[0]).toBe('Ozempic (Semaglutide), part d:\n- 2024: $12,970,296,347 in all, 10,417,182 claims, 1,952,637 people, $1,245 a claim\n\nFrom CMS. Spending is before rebates from makers.');

                // A service with nothing on the words says so; one that does not answer is not taken for an answer.
                answer = () => ({ status: 404 });
                expect((await turn('medical-fda-drug-information', [['drug_facts', { drug: 'nosuchdrug', about: 'uses' }]])).told[0]).toMatch(/^openFDA has nothing on that. Try other words, such as the generic name. Finding nothing is not the same as safe/);
                answer = () => '<html>down</html>';
                const down = await turn('medical-icd10-code-lookup', [['icd10_lookup', { terms: 'gout' }]]);
                expect(down.told[0]).toBe('The ICD-10 table could not be read just now (it did not answer as expected). Say so; do not answer from memory as if it had been read.');
                expect(down.events.find((event) => event.type === 'toolFailed')).toBeTruthy();

                // A chat without such a skill has none of these.
                const plain = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'medical-board-exam-prep'] });
                state.chatCalls.length = 0;
                state.toolPlan = [];
                await send(plain.id, { content: 'hello' });
                expect((state.chatCalls[0].tools || []).map((tool) => tool.function.name)).not.toContain('pubmed_search');
            } finally {
                state.toolPlan = [];
                setRemoteTransport(before);
                setToolCallLimit(null);
            }
        });

        test('look_up_object reads the object\'s article and photograph, the photograph only for a model that can see', async () => {
            const asked = [];
            const before = setRemoteTransport({
                lookup: async () => [{ address: '93.184.216.34', family: 4 }],
                request: async (url) => {
                    asked.push(url.href);
                    if (url.hostname === 'upload.wikimedia.org') return { status: 200, headers: { 'content-type': 'image/jpeg' }, stream: Readable.from([Buffer.from('jpeg bytes')]) };
                    const body = url.searchParams.get('list') === 'search' ? { query: { search: [{ title: 'Pipe wrench' }] } }
                        : { query: { pages: [{ title: 'Pipe wrench', extract: 'A pipe wrench is an adjustable wrench.\n\n== History ==\nPatented in 1869.\n\n== Design ==\nIt has a hook jaw and a heel jaw on a handle, set by a knurled nut.', thumbnail: { source: 'https://upload.wikimedia.org/x/pipe.jpg' } }] } };
                    return { status: 200, headers: { 'content-type': 'application/json' }, stream: Readable.from([Buffer.from(JSON.stringify(body))]) };
                }
            });
            const look = async () => {
                const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'cadsmith-make-model'] });
                state.chatCalls.length = 0;
                state.toolPlan = [[['look_up_object', { name: 'pipe wrench' }]]];
                await send(chat.id, { content: 'make a pipe wrench' });
                return { tools: state.chatCalls[0].tools.map((tool) => tool.function.name), told: state.chatCalls[1].messages.at(-1) };
            };
            try {
                const blind = await look();
                expect(blind.tools).toContain('look_up_object');
                expect(new URL(asked[0]).searchParams.get('srsearch')).toBe('pipe wrench');
                expect(blind.told.content).toMatch(/^Pipe wrench \(Wikipedia, https:\/\/en\.wikipedia\.org\/wiki\/Pipe_wrench\):\n\nA pipe wrench is an adjustable wrench\.\n\nDesign:\nIt has a hook jaw and a heel jaw on a handle, set by a knurled nut\.\n\nParts the article names: hook, jaw, heel, handle, nut\. Check them against the photograph; keep the ones this object has and add any it leaves out\.\n\nA photograph of it is attached/);
                expect(blind.told.content).not.toContain('Patented');
                expect(blind.told.content).toContain('Now plan before you build');
                expect(blind.told.content).toContain('This model cannot see pictures, so they were not sent.');
                expect(blind.told.images).toBeUndefined();
                state.vision = true;
                const seeing = await look();
                expect(seeing.told.images).toEqual([Buffer.from('jpeg bytes').toString('base64')]);
            } finally {
                state.vision = false;
                setRemoteTransport(before);
            }
            expect(objectText('Intro.\n\n== See also ==\nOther.\n\n== Construction ==\nTwo jaws.')).toBe('Intro.\n\nConstruction:\nTwo jaws.');
            // The parts an article names, by rule: named twice, or once after "with a" and its kind; history left out, and
            // the object itself is not one of its parts; a describing word goes with a part when it is used twice.
            expect(objectParts('A kettle is a vessel with a lid, a spout and a handle.\n\n== History ==\nThe handle of 1890 had a wooden grip.\n\n== Electric kettles ==\nThe heating element sits under the flat bottom. The heating element is enclosed. The handle stays cool.', 'Kettle')).toEqual(['lid', 'spout', 'handle', 'heating element']);
            expect(objectParts('A C-clamp holds work. The clamp has a frame and a screw. The screw turns.', 'C-clamp')).toEqual(['frame', 'screw']);
            expect(objectParts('A thing people like.', 'Thing')).toEqual([]);
            expect(partsMissing(['hook jaw: 30 long', 'adjusting nut: knurled', 'spring clip'], 'jaw = Box(1, 2, 3)')).toEqual(['adjusting nut', 'spring clip']);
            expect(planSize('70 x 80 × 120 mm')).toEqual([70, 80, 120]);
            expect(sizeFault([80, 70, 118], [70, 80, 120])).toBeNull();
            // The plan's pieces however they were written; none given, none checked.
            expect([planPieces(3), planPieces('3'), planPieces('3 pieces'), planPieces(undefined), planPieces('none')]).toEqual([3, 3, 3, null, null]);
            const jaw = { file: 'wrench.stl', triangles: 9, bodies: 1, size: [1, 1, 1] };
            expect(piecesFault([jaw], jaw, null)).toBeNull();
            expect(piecesFault([jaw], jaw, 1)).toBeNull();
            expect(piecesFault([jaw], jaw, 3)).toBe('It is one solid piece, but the plan says 3: parts that should be apart are joined.');
            // Each piece exported to a file of its own counts too.
            const parts = [jaw, { ...jaw, file: 'jaw.stl' }, { ...jaw, file: 'handle.stl' }, { ...jaw, file: 'nut.stl' }];
            expect(piecesFault(parts, jaw, 3)).toBeNull();
            expect(piecesFault([{ ...jaw, bodies: 2 }], { ...jaw, bodies: 2 }, 1)).toMatch(/^It is 2 separate pieces, but the plan says one: parts that should be joined do not touch/);
            // A corrected plan takes the old one's place only where it is given.
            const held = { parts: ['band'], size: [62, 15, 19], pieces: 1, said: false };
            expect(replan(held, { change: [] })).toBe(false);
            expect(replan(held, { size: '40 x 15 x 3', pieces: 2 })).toBe(true);
            expect(held).toEqual({ parts: ['band'], size: [40, 15, 3], pieces: 2, said: false });
            // How a shown model may be spoken of.
            expect(groundLine(null, null)).toBe('Tell the user what was built from these numbers. Nothing checked it against a plan, so do not say it matches one.');
            expect(groundLine({ size: [1, 2, 3], pieces: 1 }, 'It measures …')).toMatch(/It does not match the plan: do not say it matches, is as specified or is correct\.$/);
            expect(groundLine({ size: null, pieces: null }, null)).toMatch(/The plan gave no size, so its size was not checked/);
            expect(groundLine({ size: [1, 2, 3], pieces: null }, null, 1)).toBe('Tell the user what was built from these numbers. The size check passed, so you may say it matches the plan, but say what is still to fix.');
            // An export to another path is named with the one wanted.
            expect(exportsElsewhere('export_stl(r, "./output/arm.stl")\nexport_step(r, "arm.step")\nexport_stl(r, \'/tmp/x.stl\')', 'arm')).toEqual(['arm.step', '/tmp/x.stl']);
            expect(noModelWhy('arm', 'result = Box(1, 1, 1)', [])).toMatch(/^the script ran but exported no model\./);
            expect(noModelWhy('arm', 'export_stl(r, "parts/arm.stl")', [])).toBe('the script exported to parts/arm.stl, which is not where a model is read from. Export to ./output/arm.step and ./output/arm.stl instead: export_step(result, "./output/arm.step") and export_stl(result, "./output/arm.stl")');
            // A claim that it matches, is as specified or is correct, held to the last build; a drawn badge counts.
            const off = { failed: false, planFault: 'It measures 10 × 64 × 80 but the plan says about 64 × 80 × 120.' };
            expect(buildClaim('The phone stand matches your specifications.', off)).toBe('matches your specifications');
            expect(buildClaim('It is built as specified, 64 mm tall.', off)).toBe('as specified');
            expect(buildClaim('```component\n<Badge color="success">Built successfully</Badge>\n```', { failed: true, planFault: null })).toBe('Built successfully');
            expect(buildClaim('```python\n# matches the plan\n```\nIt is 10 mm tall, not 64 mm as planned.', off)).toBeNull();
            expect(buildClaim('The phone stand matches your specifications.', { failed: false, planFault: null })).toBeNull();
            expect([buildClaim("It doesn't match the plan yet.", off), buildClaim('It does not quite match the plan.', off)]).toEqual([null, null]);
            expect(buildClaim('The phone stand matches your specifications.', null)).toBeNull();
            expect(BUILD_CLAIM_ASK('as specified', { failed: true })).toMatch(/^You wrote "as specified", but the last build failed and was not shown\./);
            // The Hairline example already given is named instead of "the closest figure".
            expect(exampleGiven(new Map([['file:hairline-hairline-create/examples/spring-button.js', 'given']]), { messages: [] })).toBe('examples/spring-button.js');
            expect(exampleGiven(new Map(), { messages: [{ steps: [{ tool: 'Skill file', input: 'examples/lever.js (Hairline Create)', failed: null }] }] })).toBe('examples/lever.js');
            expect(exampleGiven(new Map(), { messages: [{ steps: [{ tool: 'Skill', input: 'Hairline Create', failed: null }] }] })).toBe('examples/spring-button.js');
            expect(exampleGiven(new Map(), { messages: [] })).toBeNull();
            expect(HAIRLINE_GROUND).toContain('do not say it matches the plan');
        });


        test('the Algorithmic Art build fills the skill\'s viewer template, checks the sketch in a browser when it can, and shows the page', async () => {
            const sketch = 'let params = { seed: 12345, count: 900, colorPalette: ["#d97757"] };\nfunction setup() { createCanvas(800, 800); initializeSystem(); }\nfunction initializeSystem() { background(250); }\nfunction draw() { for (let i = 0; i < params.count; i++) point(random(width), random(height)); }';
            const controls = [{ name: 'count', label: 'Grains & dots', type: 'slider', min: 100, max: 2000, step: 100 }, { name: 'colorPalette.0', label: 'First colour', type: 'color' }, { name: 'x" onload="y', label: 'Bad', type: 'slider' }];
            const template = fs.readFileSync(new URL('../../server/instructions/library/anthropic/anthropic-algorithmic-art/templates/viewer.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
            const turn = async (chat, plan) => {
                state.chatCalls.length = 0;
                state.toolPlan = plan.map((call) => [call]);
                const { events } = await send(chat.id, { content: 'make it' });
                return { told: plan.map((call, at) => state.chatCalls[at + 1].messages.at(-1).content), reply: events.at(-1).reply.content, tools: state.chatCalls[0].tools.map((tool) => tool.function.name) };
            };
            const uploads = [];
            let out = '';
            try {
                // Without sandboxes the page is made all the same, and it is said that nobody has opened it.
                const chat = await readChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'anthropic-algorithmic-art'] });
                const plain = await turn(chat, [['art_build', { title: 'Drift "one"', subtitle: 'Grains < noise', code: sketch, controls }]]);
                expect(plain.tools).toEqual(expect.arrayContaining(['art_build', 'art_change']));
                expect(plain.told[0]).toMatch(/^Built "Drift one" from the skill's viewer template and showed it to the user in the chat, with 2 controls\. It was not opened in a browser here\./);
                expect(plain.reply.match(/<Frame height="640px" title="Drift one" palette="anthropic-dark:text, /g)).toHaveLength(1);
                expect(plain.reply).toContain('<script src="https://cdnjs.cloudflare.com/ajax/libs/p5.js/1.7.0/p5.min.js"></script>');
                expect(plain.reply).toContain('<div class="subtitle">Grains &lt; noise</div>');
                expect(plain.reply).toContain('<label>Grains &amp; dots</label>');
                expect(plain.reply).toContain('<input type="color" id="colorPalette.0"');
                expect(plain.reply).toContain(sketch);
                // What the template says to always keep is there word for word; its placeholders and web fonts are not.
                const fixed = template.slice(template.indexOf('function updateSeedDisplay()'), template.indexOf('function resetParameters()')).trim();
                expect(plain.reply).toContain(fixed);
                expect(plain.reply).not.toMatch(/fonts\.googleapis|TITLE - EDIT|fill this in|particleCount|onload="y/);

                // A sketch without a needed part, or that cannot be read as JavaScript, is never shown.
                const wrong = await turn(chat, [['art_build', { title: 'Drift', code: 'function draw() {}', controls: [] }], ['art_build', { title: 'Drift', code: sketch.replace('background(250);', 'background(250;'), controls }]]);
                expect(wrong.told[0]).toMatch(/^FAILED \(attempt 1 of 8\): The sketch has no let params = \{ seed: 12345, \.\.\. \}, no function setup\(\), no function initializeSystem\(\)\.\nWHERE: the error names no line\.\nNEXT: [^\n]+\n\nAlso:\nEach is needed, written just so\./);
                expect(wrong.told[1]).toMatch(/^FAILED \(attempt 2 of 8\): run: the figure fails when it is opened in a browser: .*\(sketch\.js:3\)\nWHERE: /);
                expect(wrong.reply).not.toContain('<Frame ');
                expect(wrong.reply).toContain('_The artwork “Drift” is not shown: it did not work when it was opened._');

                process.env.SANDBOX_API_KEY = 'rnd_test';
                process.env.SANDBOX_WORKSPACE_ID = 'tea-test';
                process.env.SANDBOX_SNAPSHOT = 'mollama-skills';
                setSandboxClient({
                    create: async () => ({ id: 'sbx-art', status: 'running' }),
                    exec: async (id, line) => {
                        const events = line.includes('timeout') ? [{ type: 'output', stream: 'stdout', data: out.shift?.() || '' }, { type: 'exit', exit_code: 0 }] : [{ type: 'exit', exit_code: 0 }];
                        return (async function* () { yield* events; })();
                    },
                    upload: async (id, where, data) => { uploads.push({ where, data: Buffer.from(data).toString() }); },
                    download: async () => ({ data: Buffer.from('') }),
                    terminate: async () => {}
                });
                // With sandboxes it is opened first: what fails or draws nothing goes back, and is mended by its changes.
                out = ['PROBE {"errors":[],"colours":1,"canvas":true}\n', 'PROBE {"errors":["grain is not defined"],"colours":9,"canvas":true}\n', 'PROBE {"errors":[],"colours":164,"canvas":true}\n', 'NOP5\n'];
                const mended = await turn(chat, [['art_build', { title: 'Drift', code: sketch, controls }], ['art_change', { change: [{ find: 'count: 900', replace: 'count: 901' }] }], ['art_change', { change: [{ find: 'count: 901', replace: 'count: 902' }] }]]);
                expect(mended.told[0]).toContain('run: the figure draws nothing: its canvas is one flat colour after forty frames.');
                expect(mended.told[1]).toContain('run: the figure fails when it is opened in a browser: grain is not defined');
                expect(mended.told[2]).toContain('It was opened in a browser, every control and button was used, and it ran without errors.');
                expect(mended.reply.match(/<Frame /g)).toHaveLength(1);
                expect(mended.reply).toContain('count: 902');
                expect(uploads.find((one) => one.where === '/root/job/main.sh').data).toContain('/root/node/node_modules/p5/lib/p5.min.js');
                expect(uploads.filter((one) => one.where === '/root/work/page.html').at(-1).data).toContain('count: 902');

                // A snapshot that has no p5 yet is not a fault of the sketch.
                const older = await turn(chat, [['art_change', { title: 'Drift two' }]]);
                expect(older.told[0]).toMatch(/^Built "Drift two" .* It was not opened in a browser here\./);
            } finally {
                state.toolPlan = [];
                setSandboxClient(null);
                setToolCallLimit(null);
                delete process.env.SANDBOX_API_KEY;
                delete process.env.SANDBOX_WORKSPACE_ID;
                delete process.env.SANDBOX_SNAPSHOT;
            }
        });

        test('a program the model writes runs in a sandbox with no network, on the person\'s files, once they allow it, and the sandbox is always thrown away', async () => {
            const made = [];
            const uploads = [];
            const lines = [];
            const sent = [];
            const ended = [];
            let fault = null;
            let madeList = 'out/summary.pdf\nnotes.txt\n';
            process.env.SANDBOX_API_KEY = 'rnd_test';
            process.env.SANDBOX_WORKSPACE_ID = 'tea-test';
            process.env.SANDBOX_SNAPSHOT = 'mollama-skills';
            setSandboxClient({
                create: async (options) => {
                    if (fault === 'start') throw new Error('quota reached');
                    made.push(options);
                    return { id: `sbx-${made.length}`, status: 'running' };
                },
                exec: async (id, line) => {
                    lines.push(line);
                    if (fault === 'run' && line.includes('timeout')) throw new Error('stream lost');
                    if (fault === 'gone' && id === 'sbx-1') throw new Error('sandbox not found');
                    const events = line.includes('timeout') ? [{ type: 'output', stream: 'stdout', data: 'made it\n' }, { type: 'exit', exit_code: 0 }]
                        : line.startsWith('cd /root/work && find') ? [{ type: 'output', stream: 'stdout', data: madeList }, { type: 'exit', exit_code: 0 }]
                            : [{ type: 'exit', exit_code: 0 }];
                    return (async function* () { yield* events; })();
                },
                upload: async (id, where, data) => { sent.push({ id, where, data: Buffer.from(data).toString() }); },
                download: async (id, where) => ({ data: Buffer.from(`content of ${where}`) }),
                terminate: async (id) => { ended.push(id); }
            });
            setFilesFetch(async (url, options) => {
                if (!String(url).endsWith('/files/upload')) return fakeFilesystemOne(url, options);
                uploads.push({ folder: options.body.get('basePath'), paths: options.body.get('relativePaths'), conflict: options.body.get('onConflict') });
                return json(201, { success: true });
            });
            try {
                const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['anthropic-pdf'] });
                const turn = async (input, answer) => {
                    state.toolPlan = [[['run_program', input]]];
                    state.chatCalls = [];
                    const pending = send(chat.id, { content: 'make a summary' });
                    for (let tries = 0; tries < 200 && !waitingPermissions().some((waiting) => waiting.chatId === chat.id); tries += 1) await wait(25);
                    const waiting = waitingPermissions().find((one) => one.chatId === chat.id);
                    expect(waiting).toBeTruthy();
                    expect((await post(`/chats/${chat.id}/permission`, { id: waiting.id, answer })).status).toBe(200);
                    await pending;
                    return state.chatCalls[1].messages.at(-1).content;
                };
                const work = { language: 'python', code: 'print("made it")', files: ['/docs/report.pdf'] };

                // It changes the person's files, so it waits for them; refused, no sandbox is started.
                await turn(work, 'no');
                expect(made).toHaveLength(0);

                // Allowed: a sandbox starts from the prepared snapshot with the network shut, the person's file and the
                // program go in, the program runs, what it made comes back and is saved beside the file, and the sandbox goes.
                const told = await turn(work, 'once');
                expect(made).toEqual([expect.objectContaining({ snapshotName: 'mollama-skills', networkPolicy: { type: 'deny-all' } })]);
                expect(sent.map((one) => one.where)).toEqual(['/root/work/report.pdf', '/root/job/main.py', '/root/job/hook/sitecustomize.py']);
                expect(sent[0].data).toBe(fsFiles['/docs/report.pdf'].bytes.toString());
                expect(sent[1].data).toBe('print("made it")');
                expect(lines.find((line) => line.includes('timeout'))).toMatch(/^cd \/root\/work && export .*timeout -k 5 300 python \/root\/job\/main\.py$/);
                expect(lines.join('\n')).not.toMatch(/rnd_test|tea-test/);
                expect(uploads).toEqual([{ folder: '/docs', paths: '["out/summary.pdf","notes.txt"]', conflict: 'rename' }]);
                // The sandbox is kept for this chat, so what the run left is there for the next one.
                expect(ended).toEqual([]);
                expect(told).toMatch(/^The python program finished with exit code 0\.\n\nIt printed:\nmade it/);
                expect(told).toMatch(/Saved in \/docs: out\/summary\.pdf, notes\.txt\./);
                const offered = state.chatCalls[0].tools.find((tool) => tool.function.name === 'run_program');
                expect(offered.function.description).toMatch(/no network/);
                expect(offered.function.description).toMatch(/PDF in \/root\/skills\/pdf/);
                expect(offered.function.parameters.properties.minutes).toMatchObject({ minimum: 1, maximum: 30 });

                // The next run in the chat uses the same sandbox, and may be given longer to run.
                lines.length = 0;
                expect(await turn({ ...work, minutes: 20 }, 'once')).toMatch(/^The python program finished/);
                expect(made).toHaveLength(1);
                expect(lines.find((line) => line.includes('timeout'))).toMatch(/timeout -k 5 1200 python/);

                // A kept sandbox that has gone is replaced, and the model is told the earlier files are gone.
                fault = 'gone';
                expect(await turn(work, 'once')).toMatch(/^This run started on a fresh computer: the files earlier runs left are gone\.\n\nThe python program finished/);
                expect(made).toHaveLength(2);
                expect(ended).toEqual(['sbx-1']);
                fault = null;

                // Left alone, a kept sandbox is let go.
                await releaseSandboxes();
                expect(ended).toEqual(['sbx-1', 'sbx-2']);

                // A sandbox that cannot start, and a run that breaks, each say nothing was run.
                fault = 'start';
                expect(await turn(work, 'once')).toBe('Nothing was run. A sandbox could not be started: quota reached');
                fault = 'run';
                expect(await turn(work, 'once')).toBe('Nothing was run. stream lost');
                await releaseSandboxes();
                expect(ended).toEqual(['sbx-1', 'sbx-2', 'sbx-3']);
                fault = null;
                expect(await turn({ language: 'ruby', code: 'puts 1', files: ['/docs/report.pdf'] }, 'once')).toMatch(/^Nothing was run\. Say what the program is written in/);

                // A program given no files and no folder reads nothing of the person's and saves nothing, so it runs
                // without asking; what it makes is reported, not saved.
                const before = uploads.length;
                state.toolPlan = [[['run_program', { language: 'bash', code: 'ls /root/skills' }]]];
                state.chatCalls = [];
                const { events: looked } = await send(chat.id, { content: 'look around' });
                expect(looked.some((event) => event.type === 'permission')).toBe(false);
                expect(state.chatCalls[1].messages.at(-1).content).toMatch(/^The bash program finished with exit code 0\.[\s\S]*nothing was saved\. To save any of it, call change_program with save listing the files and save_to/);
                expect(uploads).toHaveLength(before);

                // Pictures named in look come back to a model that can see, as images on the result, and are not saved;
                // one that was not made is said to be missing.
                madeList = 'shots/front.png\nfigure.html\n';
                state.vision = true;
                state.toolPlan = [[['run_program', { language: 'bash', code: 'chromium --headless --screenshot=shots/front.png figure.html', look: ['shots/front.png', 'shots/side.png'] }]]];
                state.chatCalls = [];
                await send(chat.id, { content: 'build it and look' });
                const seenResult = state.chatCalls[1].messages.at(-1);
                expect(seenResult.images).toEqual([Buffer.from('content of /root/work/shots/front.png').toString('base64')]);
                expect(seenResult.content).toMatch(/The pictures you asked to see are attached: shots\/front\.png\. Not attached \(not made[^)]*\): shots\/side\.png\./);
                expect(uploads).toHaveLength(before);

                // A model that cannot see is told the pictures were not sent.
                state.vision = false;
                state.toolPlan = [[['run_program', { language: 'bash', code: 'chromium --headless --screenshot=shots/front.png figure.html', look: ['shots/front.png'] }]]];
                state.chatCalls = [];
                await send(chat.id, { content: 'look again' });
                expect(state.chatCalls[1].messages.at(-1).images).toBeUndefined();
                expect(state.chatCalls[1].messages.at(-1).content).toMatch(/This model cannot see pictures, so they were not sent\.$/);
                madeList = 'out/summary.pdf\nnotes.txt\n';

                // With sandboxes set up, a skill whose files are in the snapshot lacks nothing.
                const lacks = async (id) => (await get('/skills')).data.skills.find((skill) => skill.id === id).needs;
                expect(await lacks('anthropic-pdf')).toEqual([]);
                expect(await lacks('anatomy-anatomy')).toEqual([]);

                // Without the settings, nothing is offered, and the skills say what they lack again.
                delete process.env.SANDBOX_SNAPSHOT;
                state.toolPlan = [];
                state.chatCalls = [];
                await send(chat.id, { content: 'hello' });
                expect((state.chatCalls[0].tools || []).some((tool) => tool.function.name === 'run_program')).toBe(false);
                expect(await lacks('anatomy-anatomy')).toEqual(['commands']);
            } finally {
                await releaseSandboxes();
                setSandboxClient(null);
                setFilesFetch(fakeFilesystemOne);
                delete process.env.SANDBOX_API_KEY;
                delete process.env.SANDBOX_WORKSPACE_ID;
                delete process.env.SANDBOX_SNAPSHOT;
            }
        });

        describe('A program too long for the room left', () => {
            const ran = [];
            let exits = [];
            let errors = null;
            const inSandbox = {};
            const withSandbox = async (work) => {
                process.env.SANDBOX_API_KEY = 'rnd_test';
                process.env.SANDBOX_WORKSPACE_ID = 'tea-test';
                process.env.SANDBOX_SNAPSHOT = 'mollama-skills';
                ran.length = 0;
                exits = [];
                let code = '';
                errors = null;
                setSandboxClient({
                    create: async () => ({ id: 'sbx-1', status: 'running' }),
                    exec: async (id, line) => {
                        const runs = line.includes('timeout');
                        if (runs) ran.push(code);
                        const exit = runs ? exits.shift() ?? 0 : 0;
                        const events = [...(exit ? [{ type: 'output', stream: 'stderr', data: errors || 'SyntaxError: invalid syntax\n' }] : []), { type: 'exit', exit_code: exit }];
                        return (async function* () { yield* events; })();
                    },
                    upload: async (id, where, data) => { if (where.startsWith('/root/job/main')) code = Buffer.from(data).toString(); },
                    download: async (id, where) => {
                        if (!inSandbox[where]) throw new Error('not found');
                        return { data: Buffer.from(inSandbox[where]) };
                    },
                    terminate: async () => {}
                });
                try {
                    await work(await newChat({ model: 'qwen2.5-coder:7b', skills: ['anthropic-pdf'] }));
                } finally {
                    await releaseSandboxes();
                    setSandboxClient(null);
                    state.toolPlan = [];
                    delete process.env.SANDBOX_API_KEY;
                    delete process.env.SANDBOX_WORKSPACE_ID;
                    delete process.env.SANDBOX_SNAPSHOT;
                }
            };
            const turn = async (chat, plan) => {
                state.toolPlan = plan;
                state.chatCalls.length = 0;
                const { events } = await send(chat.id, { content: 'draw it' });
                return { events, steps: events.at(-1).reply?.steps || [], asked: state.chatCalls.map((call) => call.messages.at(-1).content) };
            };

            test('a call cut off in the middle is never run: what there is of the program is kept and the model goes on from there', async () => {
                await withSandbox(async (chat) => {
                    const half = JSON.stringify({ language: 'python', code: 'a = 1\nb = 2\nprint(a +' }).slice(0, -2);
                    const { steps, asked, events } = await turn(chat, [
                        { cut: { name: 'run_program', text: half }, said: 'Here goes.' },
                        { cut: { name: 'change_program', text: '{"add":"c = 3\\nd = ' } },
                        [['change_program', { add: 'print(a + b + c)\n' }]]
                    ]);
                    // Nothing ran until the program was whole, and it was sent once, in three parts.
                    expect(ran).toEqual(['a = 1\nb = 2\nc = 3\nprint(a + b + c)\n']);
                    expect(asked[1]).toMatch(/^Your call to run_program was cut off because you ran out of room, and it was not run\. The program is kept as far as you got: 2 lines, ending with\n\na = 1\nb = 2\n\nDo not write it again\. Go on with change_program/);
                    expect(asked[2]).toMatch(/3 lines, ending with\n\na = 1\nb = 2\nc = 3/);
                    expect(steps.map((step) => [step.tool, step.input, step.failed])).toEqual([['Program', '2 lines so far', null], ['Program', '3 lines so far', null], ['Program', 'a change to the program', null]]);
                    expect(events.at(-1).type).toBe('done');
                });
            });

            test('a program is mended by sending only what changes, read by its lines, and written in parts', async () => {
                await withSandbox(async (chat) => {
                    exits = [1];
                    const first = await turn(chat, [
                        [['run_program', { language: 'python', code: 'x = 1\nprint(x\n' }]],
                        [['change_program', { change: [{ find: 'print(y', replace: 'print(x)' }] }]],
                        [['change_program', { show: '2-9' }]],
                        [['change_program', { change: [{ find: 'print(x', replace: 'print(x)' }] }]]
                    ]);
                    expect(ran).toEqual(['x = 1\nprint(x\n', 'x = 1\nprint(x)\n']);
                    expect(first.asked[1]).toMatch(/SyntaxError: invalid syntax[\s\S]*The program is kept\. To mend it, send only what changes with change_program\.$/);
                    expect(first.asked[2]).toMatch(/^Nothing was changed or run\. The find text of change 1 is not in it\./);
                    expect(first.asked[3]).toBe('Lines 2 to 2 of 2 (line: text):\n   2: print(x');

                    // It is still there for the next message, and a text that occurs twice is not guessed at.
                    const second = await turn(chat, [
                        [['change_program', { change: [{ find: 'x', replace: 'z' }] }]],
                        [['run_program', { language: 'node', code: 'const a = 1;', unfinished: true }]],
                        [['change_program', { add: 'const b = 2;', unfinished: true }]],
                        [['change_program', { add: 'console.log(a + b);' }]]
                    ]);
                    expect(second.asked[1]).toMatch(/occurs 2 times/);
                    expect(second.asked[2]).toMatch(/^Kept, not run yet\. The program has 1 lines so far/);
                    expect(ran.at(-1)).toBe('const a = 1;\nconst b = 2;\nconsole.log(a + b);');
                    expect(ran).toHaveLength(3);

                    // Nothing to change in a chat that has no program.
                    const other = await newChat({ model: 'qwen2.5-coder:7b', skills: ['anthropic-pdf'] });
                    expect((await turn(other, [[['change_program', { add: 'x' }]]])).asked[1]).toMatch(/^There is no program in this chat to change/);
                });
            });

            test('a failed program names the skill page on its library that was not read, and keeps the end of a long error', async () => {
                await withSandbox(async () => {
                    const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['cadsmith-make-model'] });
                    errors = `Traceback\n  File "/root/env/lib/python3.11/site-packages/build123d/build_common.py", line 1\n${'x'.repeat(6000)}\nTypeError: Hole.__init__() got an unexpected keyword argument 'center'\n`;
                    exits = [1, 1, 137];
                    const wrong = { language: 'python', code: 'from build123d import *\nHole(center=1)\n' };
                    const before = await turn(chat, [[['run_program', wrong]]]);
                    const told = before.asked[1];
                    const first = await turn(chat, [
                        [['open_skill_file', { skill: 'cadsmith-make-model', file: 'references/build123d-guide.md' }]],
                        [['change_program', { change: [{ find: 'center=1', replace: 'center=2' }] }]],
                        [['change_program', { change: [{ find: 'center=2', replace: 'radius=2' }] }]]
                    ]);
                    expect(told).toMatch(/Traceback[\s\S]*\[\.\.\. [\d,]+ characters left out \.\.\.\][\s\S]*unexpected keyword argument 'center'/);
                    expect(told).toMatch(/The skill CadSmith Make Model has a page on build123d that you have not read in this reply: call open_skill_file with skill "cadsmith-make-model" and file "references\/build123d-guide\.md" before trying again\.$/);
                    // Once it is read, it is not named again.
                    expect(first.asked[2]).toMatch(/The program is kept\. To mend it, send only what changes with change_program\.$/);
                    // Ended by the computer long before its time was up is memory, not time.
                    expect(first.asked[3]).toMatch(/was ended by the computer it ran on after \d+ seconds, most likely for using too much memory/);
                    // What was sent is on each step, for the person to open.
                    expect([...before.steps, ...first.steps].map((step) => step.sent || null)).toEqual([wrong.code, null, 'Replace:\ncenter=1\n\nWith:\ncenter=2', 'Replace:\ncenter=2\n\nWith:\nradius=2']);
                    const saved = (await get(`/chats/${chat.id}`)).data.chat.messages[1];
                    expect(saved.steps[0].sent).toBe(wrong.code);
                });
            });

            test('files an earlier run made are saved without running anything', async () => {
                const uploads = [];
                setFilesFetch(async (url, options) => {
                    if (!String(url).endsWith('/files/upload')) return fakeFilesystemOne(url, options);
                    uploads.push({ folder: options.body.get('basePath'), paths: options.body.get('relativePaths') });
                    return new Response(JSON.stringify({ success: true }), { status: 201, headers: { 'Content-Type': 'application/json' } });
                });
                try {
                    await withSandbox(async (chat) => {
                        inSandbox['/root/work/out/a.stl'] = 'solid';
                        const ask = async (input) => {
                            state.toolPlan = [[['change_program', input]]];
                            state.chatCalls.length = 0;
                            const { events } = await send(chat.id, { content: 'save it' });
                            expect(events.some((event) => event.type === 'permission')).toBe(false);
                            return state.chatCalls[1].messages.at(-1).content;
                        };
                        const gone = { save: ['out/a.stl'], save_to: '/casts' };
                        expect(await ask(gone)).toMatch(/^Nothing was saved: the computer those files were on is gone/);
                        await turn(chat, [[['run_program', { language: 'bash', code: 'make' }]]]);
                        expect(await ask({ save: ['out/a.stl', 'out/none.stl'], save_to: '/casts' })).toMatch(/^It made out\/a\.stl\. The user is being asked whether to save them in \/.*casts; you need not wait\. Go on, and do not say they are saved\. Not there: out\/none\.stl\.$/);
                        expect(uploads).toHaveLength(0);
                        const offered = (await get(`/chats/${chat.id}`)).data.chat.messages.at(-1).steps[0].save;
                        expect((await post(`/chats/${chat.id}/saves/${offered.id}`, { answer: 'save' })).status).toBe(200);
                        expect(uploads).toHaveLength(1);
                        expect(uploads[0].paths).toBe('["out/a.stl"]');
                        expect(ran).toEqual(['make']);
                        // Without a folder nothing of the person's is touched, and nothing is saved.
                        expect((await turn(chat, [[['change_program', { save: ['out/a.stl'] }]]])).asked[1]).toMatch(/^Nothing was saved\. Say which folder/);
                    });
                } finally {
                    setFilesFetch(fakeFilesystemOne);
                }
            });

            test('the Python a program runs under is told where a stopped program was and what a wrong call accepts', () => {
                expect(PYTHON_HOOK).toContain('faulthandler.register(signal.SIGTERM');
                expect(PYTHON_HOOK).toContain('What it accepts: ');
            });

            test('a program nobody answered for is not run, says why, and the model is told how to go on without asking', async () => {
                setPermissionWait(60);
                try {
                    await withSandbox(async (chat) => {
                        const { asked, steps, events } = await turn(chat, [
                            [['run_program', { language: 'bash', code: 'make', files: ['/docs/report.pdf'], save_to: '/casts' }]],
                            [['run_program', { language: 'bash', code: 'make' }]]
                        ]);
                        expect(asked[1]).toMatch(/^Mollama did not run the program: it asked whether the program may read \/docs\/report\.pdf and save files in \/.*casts, and there was no answer within 1 minute\.\n\nNobody was there to answer\. Run it again without files, which needs no permission/);
                        expect(steps.map((step) => step.failed)).toEqual(['unanswered', null]);
                        expect(events.find((event) => event.type === 'permission').asks).toMatch(/^read \/docs\/report\.pdf and save files in /);
                        expect(ran).toEqual(['make']);
                    });
                } finally {
                    setPermissionWait(null);
                }
            });

            test('a skill named by part of its name is found when only one fits', () => {
                const list = [{ id: 'hairline-hairline-create', name: 'Hairline Create' }, { id: 'anatomy-anatomy', name: 'Anatomy' }, { id: 'cadsmith-make-model', name: 'CadSmith Make Model' }, { id: 'cadsmith-make-mechanism', name: 'CadSmith Make Mechanism' }];
                expect(nearSkill(list, 'hairline')?.id).toBe('hairline-hairline-create');
                expect(nearSkill(list, 'Anatomy')?.id).toBe('anatomy-anatomy');
                expect(nearSkill(list, 'make model')?.id).toBe('cadsmith-make-model');
                expect(nearSkill(list, 'cadsmith')).toBeNull();
                expect(nearSkill(list, 'ab')).toBeNull();
                expect(nearSkill(list, '')).toBeNull();
            });

            test('a short reply that only says what it will do is told to do it, and an answer is not', () => {
                expect(promisedOnly('I will create a detailed figure of an electric bicycle. The figure will be interactive.')).toBe(true);
                expect(promisedOnly('Let me open both skills first, then build three figures.\n\n```skill-map\n<anatomy-anatomy>\n</anatomy-anatomy>\n```')).toBe(true);
                expect(promisedOnly('The motor turns the rear wheel. Let me know if you want more.')).toBe(false);
                expect(promisedOnly('Here it is.\n```component\n<Badge>Done</Badge>\n```\nI will add more if you ask.')).toBe(false);
                expect(promisedOnly(`${'An answer. '.repeat(400)}I will go on.`)).toBe(false);
                // A greeting or a question back is no promise of work, so it is never sent back to be done.
                expect(promisedOnly('Hello! I\'m here to help. What would you like to work on today?')).toBe(false);
                expect(promisedOnly('Hi there! I will do my best to help with anything you need.')).toBe(false);
                expect(promisedOnly('Sure. I\'ll draw it as a flow chart, or would you rather have a table?')).toBe(false);
                expect(promisedOnly('Sure, let me search the web for the latest version.')).toBe(true);
            });

            test('a model that calls functions itself is given the request again after a skill page, in what is sent only', () => {
                const page = { role: 'tool', tool_name: 'open_skill', content: 'SKILL: Anatomy\n\n# Anatomy' };
                pagesGiven.add(page);
                const messages = [{ role: 'user', content: 'Draw an e-bike.' }, { role: 'assistant', content: '', tool_calls: [{ function: { name: 'open_skill' } }] }, page];
                const sent = guideReminder(messages, 'Draw an e-bike.');
                expect(sent.at(-1).content).toMatch(/^SKILL: Anatomy\n\n# Anatomy\n\n\[The instructions above are for you to work by\.[^]*Draw an e-bike\.\n\nDo the next step of it now/);
                expect(page.content).toBe('SKILL: Anatomy\n\n# Anatomy');
                expect(sent.slice(0, -1)).toEqual(messages.slice(0, -1));
                const two = [...messages, { role: 'tool', tool_name: 'calculator', content: '4' }];
                expect(guideReminder(two, 'Draw an e-bike.').at(-1).content).toMatch(/^4\n\n\[The instructions above/);
                const plain = [messages[0], messages[1], { role: 'tool', tool_name: 'calculator', content: '4' }];
                expect(guideReminder(plain, 'Draw an e-bike.')).toBe(plain);
                expect(guideReminder([...messages, { role: 'assistant', content: 'Done.' }], 'Draw an e-bike.').at(-1).content).toBe('Done.');
                // A call that failed is an error, not a page: nothing is added after it.
                const failed = [messages[0], messages[1], { role: 'tool', tool_name: 'open_skill', content: 'There is no skill by that name in this chat.' }];
                expect(guideReminder(failed, 'Draw an e-bike.')).toBe(failed);
                // A failed build is followed by the request and the plan's parts, so a model mending it keeps the goal.
                const broke = { role: 'tool', tool_name: 'hairline_build', content: 'FAILED (attempt 1 of 8): run: x is not defined\nWHERE: the error names no line.\nNEXT: Mend it.' };
                mendsGiven.set(broke, '- frame: 600 mm\n- wheel: 700 mm');
                const mending = [messages[0], { role: 'assistant', content: '', tool_calls: [{ function: { name: 'hairline_build' } }] }, broke];
                expect(guideReminder(mending, 'Draw an e-bike.').at(-1).content).toBe(`${broke.content}\n\nThe user's request, which you are still working on:\nDraw an e-bike.\n\nYour plan's parts, which the script must build:\n- frame: 600 mm\n- wheel: 700 mm\n\nDo the NEXT step above now.`);
                const planless = { ...broke };
                mendsGiven.set(planless, '');
                expect(guideReminder([messages[0], mending[1], planless], 'Draw an e-bike.').at(-1).content).toMatch(/Draw an e-bike\.\n\nDo the NEXT step above now\.$/);
            });

            test('a failed build comes back as FAILED, WHERE and NEXT, counted, and the change is refused once mending does not work', () => {
                const code = Array.from({ length: 12 }, (unused, at) => `const part${at + 1} = make(${at + 1});`).join('\n');
                const fresh = () => ({ attempts: 0, errors: new Map(), last: '', lastError: '', stuck: false, stopped: false });
                const facts = { kind: 'anatomy', before: code, after: code, build: 'anatomy_build', plan: { parts: ['dial: 40 mm', 'needle: 30 mm'] } };
                const failing = { content: 'Not shown yet. 2 to fix in dial.html:\nrun: part4 is not defined (build.mjs:4)\nkit: the page draws no solids.\nMend it with anatomy_change, sending only the lines that change.', failed: 'failed', faults: ['run: part4 is not defined (build.mjs:4)', 'kit: the page draws no solids.'] };
                const mend = fresh();
                const first = mendStep('anatomy_build', failing, mend, facts);
                // The first error only, the lines it names as they are, one action, and the rest after Also.
                expect(first).toMatch(/^FAILED \(attempt 1 of 8\): run: part4 is not defined \(build\.mjs:4\)\nWHERE: the lines it names, as they are now:\n {3}2: const part2[^\n]*\n {3}3: [^\n]*\n {3}4: const part4 = make\(4\);\n {3}5: [^\n]*\n {3}6: [^\n]*\nNEXT: Mend it with anatomy_change: change only the lines named above, giving their numbers in lines\.\n\nAlso:\nkit: the page draws no solids\.$/);
                expect(first).not.toMatch(/Not shown yet|Mend it with anatomy_change, sending/);
                // A change that leaves the same first error is told so, with the lines it changed as they are now.
                const changed = code.replace('const part4 = make(4);', 'const part4 = make(40);');
                const again = mendStep('anatomy_change', failing, mend, { ...facts, after: changed });
                expect(again).toMatch(/^FAILED \(attempt 2 of 8\): [^\n]*\nWHERE: your change did not fix it: the same error came back\. The lines you changed now read:\n {3}4: const part4 = make\(40\);\nthe lines it names/);
                // A different error is new information, not a repeat.
                const other = mendStep('anatomy_change', { content: 'Nothing was changed or built. The find text of change 1 is not in it. Give the lines it replaces instead (the script has lines 1 to 12), or copy the text exactly.\nThe nearest lines are 3 to 5:\nconst part3', failed: 'failed' }, mend, { ...facts, after: changed });
                expect(other).toBe('FAILED (attempt 3 of 8): The find text of change 1 is not in it.\nWHERE: the error names no line.\nNEXT: Give the lines it replaces instead (the script has lines 1 to 12), or copy the text exactly.\n\nAlso:\nThe nearest lines are 3 to 5:\nconst part3');
                expect(mendRefusal('anatomy_change', mend, facts)).toBeNull();
                // The fifth failure with the same first error sends the model back to its plan, and its change is refused.
                mendStep('anatomy_change', failing, mend, { ...facts, after: changed });
                mendStep('anatomy_change', failing, mend, { ...facts, after: changed });
                const stuck = mendStep('anatomy_change', failing, mend, { ...facts, after: changed });
                expect(MEND_SAME).toBe(5);
                expect(stuck).toMatch(/^FAILED \(attempt 6 of 8\)[^]*\nNEXT: Call anatomy_build again with the whole script written fresh from your plan, every part of it\. Do not mend it with anatomy_change: it has failed this way 5 times\.\n\nYour plan's parts:\n- dial: 40 mm\n- needle: 30 mm\n/);
                expect(mendRefusal('anatomy_change', mend, facts).content).toBe('FAILED: not run. Your changes have not fixed this error in 5 tries: run: part4 is not defined (build.mjs:4)\nWHERE: the whole script, which mending is not fixing.\nNEXT: Call anatomy_build again with the whole script written fresh from your plan, every part of it. Do not mend it with anatomy_change.\n\nYour plan\'s parts:\n- dial: 40 mm\n- needle: 30 mm');
                expect(mendRefusal('anatomy_build', mend, facts)).toBeNull();
                // A build written fresh may be mended again; at the eighth failure the figure is not built again.
                mendStep('anatomy_build', failing, mend, facts);
                expect(mendRefusal('anatomy_change', mend, facts)).toBeNull();
                const last = mendStep('anatomy_change', failing, mend, { ...facts, after: changed });
                expect(MEND_MOST).toBe(8);
                expect(last).toMatch(/^FAILED \(attempt 8 of 8\)[^]*\nNEXT: Stop building it\. Tell the user plainly what failed \(run: part4 is not defined \(build\.mjs:4\)\) and that it is not built\./);
                expect(mendRefusal('anatomy_build', mend, facts).content).toMatch(/^FAILED: not run\. Building this has failed 8 times in this reply, the most it is tried\.\nWHERE: the last error was: run: part4[^\n]*\nNEXT: Stop building it\. Tell the user plainly what failed and that it is not built\.$/);
                // A build that works starts the count again.
                const working = fresh();
                mendStep('anatomy_build', failing, working, facts);
                expect(mendStep('anatomy_change', { content: 'Built dial.html.' }, working, facts)).toBe('Built dial.html.');
                expect(working.attempts).toBe(0);
                // The first error of what came back: a builder's own list, or the why of a refusal and its next step.
                expect(firstFault({ content: 'Nothing was built. Give the whole figure, or mend the last one with hairline_change.' })).toMatchObject({ error: 'Nothing was built.', next: 'Give the whole figure, or mend the last one with hairline_change.' });
                expect(firstFault({ content: 'Nothing was built yet: first say what you are building. Call this again with parts.' })).toMatchObject({ error: 'Nothing was built yet: first say what you are building.', next: 'Call this again with parts.' });
                expect(errorLine('Traceback (most recent call last):\n  File "output/bracket.py", line 3, in <module>\nValueError: Failed creating a box')).toBe('ValueError: Failed creating a box');
                expect(errorLine('file:///build.mjs:2\nTypeError: k.box is not a function\n    at x')).toBe('TypeError: k.box is not a function');
                expect(errorLine('all good')).toBe('');
            });

            test('a model whose template has no place for functions is told of them in words, calls them in words and is given back what they returned', async () => {
                const tools = [{ function: { name: 'anatomy_build', parameters: { properties: { code: { type: 'string' }, files: { type: 'array' }, change: { type: 'array' }, minutes: { type: 'integer' } } } } }];
                // Code needs no quoting, other kinds are read as what they are, and what is written after a call goes.
                const read = readWordCalls('I will build it.\n```xml\n<call name="anatomy_build">\n<arg name="code">\nconst a = "x";\nif (a < 2 && b) { c(`${a}`); }\n</arg>\n<arg name="files">["/a.txt"]</arg>\n<arg name="minutes">7</arg>\n<arg name="change"><change><find>a < b</find><replace>a > b</replace></change></arg>\n</call>\n```\nThe function returned: done!', tools);
                expect(read.calls).toEqual([{ function: { name: 'anatomy_build', arguments: { code: 'const a = "x";\nif (a < 2 && b) { c(`${a}`); }', files: ['/a.txt'], minutes: 7, change: [{ find: 'a < b', replace: 'a > b' }] } } }]);
                expect(read.text).toBe('I will build it.');
                expect(readWordCalls('No call here.', tools)).toEqual({ calls: [], text: 'No call here.', cut: null });
                expect(readWordCalls('<call name="anatomy_build"><arg name="code">one\ntwo', tools, true)).toEqual({ calls: [], text: '', cut: { name: 'anatomy_build', text: '{"code":"one\\ntwo' } });
                expect(readWordCalls('<call name="anatomy_build"><arg name="code">one', tools).calls[0].function.arguments).toEqual({ code: 'one' });

                state.template = '{% for message in messages %}{% if message.role == "user" %}<|User|>{{ message.content }}{% endif %}{% endfor %}';
                try {
                    const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'hairline-hairline-create'] });
                    state.chatCalls.length = 0;
                    state.say = [{ text: 'I will look.\n<call name="open_skill_file">\n<arg name="skill">hairline-hairline-create</arg>\n<arg name="file">rules.md</arg>\n</call>\nIt says: ten rules.' }, { text: 'Here are the rules.' }];
                    const { events } = await send(chat.id, { content: 'what are the rules?' });
                    const [first, second] = state.chatCalls;
                    expect(first.tools).toBeUndefined();
                    expect(first.messages[0].role).toBe('system');
                    expect(first.messages[0].content).toContain('FUNCTIONS\nYou can call the functions listed below.');
                    expect(first.messages[0].content).toMatch(/\n- hairline_build\(parts\? \(Write this first[^\n]*\), code \(/);
                    expect(second.messages.at(-2)).toEqual({ role: 'assistant', content: 'I will look.\n<call name="open_skill_file">\n<arg name="skill">hairline-hairline-create</arg>\n<arg name="file">rules.md</arg>\n</call>' });
                    expect(second.messages.at(-1).role).toBe('user');
                    expect(second.messages.at(-1).content).toMatch(/^\[Result of open_skill_file: instructions for you to work by\. The user did not write them, does not see them and does not want them explained\]\n[\s\S]*\n\[End of the result\. Go on with the request: do not write the result out again\. If you had begun your answer, go on from where you stopped, without writing again what you already wrote\.\]\n\nThe user's request, which you are still working on:\nwhat are the rules\?\n\nDo the next step of it now: call the function that does it, or answer\.$/);
                    expect(second.messages.some((message) => message.role === 'tool' || message.tool_calls)).toBe(false);
                    const reply = events.at(-1).reply;
                    expect(reply.steps.map((step) => [step.tool, step.failed])).toEqual([['Skill file', null]]);
                    expect(reply.content).toBe('I will look.\n\nHere are the rules.');

                    // It is stopped as soon as its call is whole, or when it begins to write a result itself, so it never goes
                    // on to make one up or to copy out the page it was given. The call is not part of the answer.
                    state.say = [{ text: ['I will look.\n<ca', 'll name="open_skill_file">\n<arg name="skill">hairline-hairline-create</arg>\n<arg name="file">concepts.md</arg>\n</call>\n\n[Result', ' of open_skill_file]\nMade up', ' and on', ' and on'] }, { text: ['Here it is.', '\nopen_skill_file returned:\n', 'SKILL: copied out'] }];
                    state.saidPieces = 0;
                    state.saidStopped = 0;
                    const stoppedAt = await send(chat.id, { content: 'and the concepts?' });
                    expect([state.saidPieces, state.saidStopped]).toEqual([4, 2]);
                    expect(stoppedAt.events.at(-1).reply.content).toBe('I will look.\n\nHere it is.');
                    expect(stoppedAt.events.filter((event) => event.type === 'token').map((event) => event.text).join('')).not.toMatch(/arg name|Made up|copied out/);
                    expect(stoppedAt.events.filter((event) => event.type === 'draft').map((event) => event.text).join('')).toContain('<arg name="file">concepts.md</arg>');

                    // A model with a place for functions is sent them as functions.
                    state.template = '{{ if .Tools }}{{ .Tools }}{{ end }}{{ range .Messages }}{{ .Role }}: {{ .Content }}{{ end }} and so on';
                    state.chatCalls.length = 0;
                    await send(chat.id, { content: 'and now?' });
                    expect(state.chatCalls[0].tools.length).toBeGreaterThan(0);
                    expect(state.chatCalls[0].messages[0].content).not.toContain('FUNCTIONS\n');
                } finally {
                    state.template = null;
                    state.say = [];
                }
                // A script in a picture is a fault the model is told of.
                expect(componentFaults('```component\n<Image>\n<svg></svg>\n<script>move()</script>\n</Image>\n```').faults[0]).toMatch(/^An Image is a still picture: the script in it never runs\./);
                expect(componentFaults('```component\n<Image alt="x">\n<svg></svg>\n</Image>\n```').faults).toEqual([]);
            });

            test('a service that says the request is too long is asked again with what was read put away, and only when nothing is left to put away does the reply end', async () => {
                const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['components', 'anatomy-anatomy'] });
                const file = ['open_skill_file', { skill: 'anatomy-anatomy', file: 'examples/dial-indicator/build.mjs' }];
                state.chatCalls.length = 0;
                state.toolPlan = [[file]];
                state.chatErrors = [null, 'request (9000 tokens) exceeds the available context size (8192 tokens)'];
                state.chatReply = 'Here it is.';
                const { events } = await send(chat.id, { content: 'draw it' });
                expect(events.find((event) => event.type === 'note' && /more than the model can read at once/.test(event.text))).toBeTruthy();
                expect(events.at(-1).reply.errorCode || null).toBe(null);
                expect(events.at(-1).reply.content).toContain('Here it is.');
                // Asked three times in all, the last time with the file cut to what fits.
                expect(state.chatCalls).toHaveLength(3);
                expect(state.chatCalls[2].messages.at(-1).content).toMatch(/\[Cut here: the last [\d,]+ characters/);

                // Said again and again, it ends as before.
                state.chatCalls.length = 0;
                state.toolPlan = [];
                state.chatErrors = Array.from({ length: 8 }, () => 'input exceeds the maximum context length');
                const ended = await send(chat.id, { content: 'and again' });
                expect(JSON.stringify(ended.events)).toContain('TOO_LONG');
                state.chatErrors = [];
            });

            test('the same failing call is not run a third time, and other work is not held back', async () => {
                await withSandbox(async (chat) => {
                    const { asked, steps } = await turn(chat, [[['run_program', {}]], [['run_program', {}]], [['run_program', {}]], [['run_program', { language: 'bash', code: 'ls' }]]]);
                    expect(asked[2]).toMatch(/^Nothing was run\. Say what the program is written in/);
                    expect(asked[3]).toMatch(/^This exact call has failed 2 times and was not run again: it would fail the same way\. Do something different\.\n\nNothing was run\./);
                    expect(steps.map((step) => step.failed)).toEqual(['failed', 'failed', 'failed', null]);
                    expect(ran).toEqual(['ls']);
                });
            });

            test('a call that cannot be kept in part is asked for again, shorter, and gives up only when nothing helps', async () => {
                await withSandbox(async (chat) => {
                    const cut = { cut: { name: 'save_to_files', text: '{"folder":"/x","content":"long' } };
                    const once = await turn(chat, [cut]);
                    expect(once.asked[1]).toBe('Your call to save_to_files was cut off because you ran out of room, and it was not run. Call it again with less in it, or leave out what it can do without.');
                    expect(once.steps).toEqual([expect.objectContaining({ input: 'cut off', failed: 'cut' })]);
                    expect(once.events.at(-1).type).toBe('done');

                    const never = await turn(chat, [cut, cut, cut, cut]);
                    expect(never.events.at(-1)).toMatchObject({ type: 'error', code: 'REPLY_CUT' });
                    expect(state.toolPlan).toHaveLength(1);

                    // Not cut for want of room, but not readable either.
                    const unread = await turn(chat, [{ ...cut, ended: 'stop' }]);
                    expect(unread.asked[1]).toMatch(/was not complete, so it could not be read, and it was not run/);

                    // Whole calls made beside the cut one are run, and the model is told about the other.
                    const both = await turn(chat, [{ ...cut, calls: [['calculator', { expression: '6 * 7' }]] }]);
                    expect(state.chatCalls[1].messages.at(-2)).toMatchObject({ role: 'tool' });
                    expect(both.asked[1]).toMatch(/^Your call to save_to_files was cut off/);
                });
            });

            test('earlier versions of a program make room before anything else does, and the last one stays', async () => {
                const usual = state.contextLength;
                try {
                    state.contextLength = 8192;
                    await withSandbox(async (chat) => {
                        const long = (n) => `# version ${n}\n${'print("a line of the program")\n'.repeat(250)}`;
                        await turn(chat, [1, 2, 3].map((n) => [['run_program', { language: 'python', code: long(n) }]]));
                        const codes = state.chatCalls.at(-1).messages.flatMap((message) => message.tool_calls || []).map((call) => call.function.arguments.code);
                        expect(codes[0]).toMatch(/^\[An earlier version of this program, [\d,]+ characters, put away to save room\./);
                        expect(codes[2]).toBe(long(3));
                        expect(ran).toHaveLength(3);
                    });
                } finally {
                    state.contextLength = usual;
                }
            });

            test('the online and pooled client passes on whole calls only, and what there is of a cut one', async () => {
                const answer = (pieces, finish) => async () => new Response([...pieces.map((call) => ({ choices: [{ delta: { tool_calls: [call] } }] })), { choices: [{ delta: {}, finish_reason: finish }] }].map((event) => `data: ${JSON.stringify(event)}\n\n`).join('') + 'data: [DONE]\n\n', { status: 200 });
                const read = async (pieces, finish) => {
                    const parts = [];
                    const cloud = createCloudClient({ id: 'pool', type: 'openai', base: 'http://pool.test', fetch: answer(pieces, finish) }, 'x');
                    for await (const part of await cloud.chat({ model: 'm', stream: true, messages: [{ role: 'user', content: 'x' }], options: {} })) parts.push(part);
                    return { calls: parts.flatMap((part) => part.message?.tool_calls || []).map((call) => call.function), cut: parts.find((part) => part.message?.tool_cut)?.message.tool_cut || null };
                };
                const call = (index, name, text) => ({ index, function: { name, arguments: text } });
                expect(await read([call(0, 'run_program', '{"code":"print(')], 'length')).toEqual({ calls: [], cut: { name: 'run_program', text: '{"code":"print(' } });
                expect(await read([call(0, 'run_program', '{"code":"x"}')], 'length')).toMatchObject({ calls: [], cut: { name: 'run_program' } });
                expect(await read([call(0, 'calculator', '{"expression":"1"}'), call(1, 'run_program', '{"co')], 'length')).toMatchObject({ calls: [{ name: 'calculator', arguments: { expression: '1' } }], cut: { name: 'run_program' } });
                expect(await read([call(0, 'calculator', '{"expression":"1"}')], 'tool_calls')).toEqual({ calls: [{ name: 'calculator', arguments: { expression: '1' } }], cut: null });
                expect(await read([call(0, 'date_time', '')], 'tool_calls')).toEqual({ calls: [{ name: 'date_time', arguments: {} }], cut: null });
            });

            test('cutInput reads an input as far as it got, whatever it was cut in the middle of', () => {
                expect(cutInput('{"language":"python","code":"a\\n\\"b\\"', 'code')).toBe('a\n"b"');
                expect(cutInput('{"code":"tail\\', 'code')).toBe('tail');
                expect(cutInput('{"code":"caf\\u00e', 'code')).toBe('caf');
                expect(cutInput('{"code":"path C:\\\\', 'code')).toBe('path C:\\');
                expect(cutInput('{"code":"two\nlines', 'code')).toBe('two\nlines');
                expect(cutInput('{"language":"python"', 'code')).toBeNull();
            });
        });

        test('Visual Explainer renders in a sandbox, goes back once to be fixed, shows in the app\'s theme with its kit named not pasted, and a long page is not sent back to the model', async () => {
            const kitFile = (name) => fs.readFileSync(new URL(`../../server/instructions/library/explainer/explainer-visual-explainer/kit/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
            const css = kitFile('kit.css');
            const builtPage = (body) => `<!doctype html><html><head><style data-ve-kit>\n${css}</style></head><body><main>${body}</main><script data-ve-kit>\n${[kitFile('reply.js'), kitFile('kit.js')].join('\n')}</script></body></html>`;
            let body = '<h1>94% of reads skip Postgres</h1>';
            let renders = 0;
            const lines = [];
            const uploaded = [];
            const started = [];
            process.env.SANDBOX_API_KEY = 'rnd_test';
            process.env.SANDBOX_WORKSPACE_ID = 'tea-test';
            process.env.SANDBOX_SNAPSHOT = 'mollama-skills';
            setSandboxClient({
                create: async (options) => { started.push(options); return { id: 'sbx-ve', status: 'running' }; },
                exec: async (id, line) => {
                    lines.push(line);
                    if (line.includes('timeout')) {
                        renders += 1;
                        const events = renders === 1
                            ? [{ type: 'output', stream: 'stdout', data: '✓ page.html  kit inlined\n  ✗ a label is cut off at 390px\n  ✗ a diagram label renders at 10.44px at 390px ("Fixed Jaw"); keep labels at 12px or more\n✗ 1 visual problem(s); the page was written. Fix them and render again.\n' }, { type: 'exit', exit_code: 1 }]
                            : [{ type: 'output', stream: 'stdout', data: '✓ page.html  kit inlined\n  ✓ Visual check: no problems\n' }, { type: 'exit', exit_code: 0 }];
                        return (async function* () { yield* events; })();
                    }
                    const events = line.startsWith('cd /root/work && find') ? [{ type: 'output', stream: 'stdout', data: 'page.html\n' }, { type: 'exit', exit_code: 0 }] : [{ type: 'exit', exit_code: 0 }];
                    return (async function* () { yield* events; })();
                },
                upload: async (id, where, data) => { uploaded.push({ where, text: Buffer.from(data).toString() }); },
                download: async () => ({ data: Buffer.from(builtPage(body)) }),
                terminate: async () => {}
            });
            try {
                // On by default for a model that can use tools, and offered only where its render can run.
                const chat = await readChat({ model: 'qwen2.5-coder:7b' });
                const source = '<!doctype html><html><head><link rel="stylesheet" href="kit.css" data-ve-kit></head><body><main><h1>Cache</h1></main></body></html>';
                state.chatCalls.length = 0;
                state.toolPlan = [[['visual_explainer_render', { page: source, title: 'Cache reads' }]], [['visual_explainer_render', { page: source, title: 'Cache reads' }]]];
                state.chatReply = 'Here is the page.';
                await send(chat.id, { content: 'explain the cache' });
                expect(uploaded.find((one) => one.where === '/root/work/page.src.html').text).toBe(source);
                // A render may reach the two addresses its page's fonts come from, and nothing else.
                expect(started[0].networkPolicy).toEqual({ type: 'allow-list', rules: [{ domain: 'fonts.googleapis.com' }, { domain: 'fonts.gstatic.com' }] });
                expect(uploaded.find((one) => one.where === '/root/job/main.sh').text).toMatch(/^node \/root\/skills\/visual-explainer\/kit\/render\.mjs page\.src\.html -o page\.html/);
                expect(state.chatCalls[1].messages.at(-1).content).toMatch(/^FAILED \(attempt 1 of 8\): ✗ a label is cut off at 390px\n[\s\S]*\nAlso:\n[\s\S]*Enough, in one change: “Fixed Jaw”: make its font-size 1\.17 times what it is, for every label of that size, and move any that would then lie on the drawing\.\n/);
                expect(state.chatCalls[2].messages.at(-1).content).toMatch(/^Rendered and showed "Cache reads" to the user in the chat, in the app's theme\. Report:/);

                // The reply holds the page with the kit's files named, and the theme in place of the kit's colours.
                const shown = (await get(`/chats/${chat.id}`)).data.chat.messages.at(-1).content;
                expect(shown).toMatch(/```component\n<Frame height="720px" title="Cache reads" palette="bg:background, surface:surface, [^"]*accent:primary[^"]*">/);
                expect(shown).toContain('<Part name="VE_CSS_1" file="explainer-visual-explainer/kit/kit.css" />');
                expect(shown).toContain('<Part name="VE_JS_1" file="explainer-visual-explainer/kit/reply.js" />');
                expect(shown).toContain('<Part name="VE_JS_2" file="explainer-visual-explainer/kit/kit.js" />');
                expect(shown).toContain('<style data-ve-kit>/*VE_CSS_1*/</style>');
                expect(shown).not.toContain(css.slice(0, 300));
                expect(shown.length).toBeLessThan(2000);

                // What was only left out is put in: the kit's link, and a label on a drawing that has none. A script's text,
                // a labelled drawing and decoration are left alone. A page is mended by sending only what changes.
                renders = 1;
                uploaded.length = 0;
                state.chatCalls.length = 0;
                const bare = '<html><head><title>Vise</title></head><body><main><svg id="viseSvg" viewBox="0 0 9 9"><path d="M0 0"/></svg><svg aria-hidden="true"></svg><svg aria-label="Kept"></svg><svg><title>Named</title></svg><script>const s = "<svg>";</script></main></body></html>';
                state.toolPlan = [[['visual_explainer_render', { page: bare, title: 'Bench vise' }]], [['visual_explainer_change', { change: [{ find: 'aria-label="Bench vise"', replace: 'aria-label="A vise whose jaw follows the pointer"' }] }]], [['visual_explainer_change', { change: [{ find: 'no such text', replace: 'x' }] }]], [['visual_explainer_change', { show: '1-3' }]]];
                const mended = await send(chat.id, { content: 'draw a vise' });
                const pages = uploaded.filter((one) => one.where === '/root/work/page.src.html').map((one) => one.text);
                expect(pages).toHaveLength(2);
                expect(pages[0]).toContain('<head>\n<link rel="stylesheet" href="kit.css" data-ve-kit>');
                expect(pages[0]).toContain('<svg id="viseSvg" viewBox="0 0 9 9" aria-label="Bench vise">');
                expect(pages[0]).toContain('<svg aria-hidden="true"></svg><svg aria-label="Kept"></svg><svg><title>Named</title></svg><script>const s = "<svg>";</script>');
                expect(pages[1]).toContain('aria-label="A vise whose jaw follows the pointer"');
                expect(state.chatCalls[1].messages.filter((message) => message.role === 'tool')[0].content).toContain('Put in for you: the kit\'s link in <head>; aria-label="Bench vise" on a drawing that had none.');
                const told = state.chatCalls.at(-1).messages.filter((message) => message.role === 'tool').map((message) => message.content);
                expect(told[2]).toMatch(/^FAILED \(attempt \d of 8\): The find text of change 1 is not in it\./);
                expect(told[3]).toMatch(/^Lines 1 to /);
                expect(mended.events.at(-1).reply.content.match(/<Frame /g)).toHaveLength(1);
                expect(mended.events.at(-1).reply.steps[0].sent).toContain('viseSvg');

                // A page with colours of its own goes back once: it would look the same in every theme. One change can
                // replace a colour everywhere.
                renders = 1;
                uploaded.length = 0;
                state.chatCalls.length = 0;
                const tinted = '<html><head><link rel="stylesheet" href="kit.css" data-ve-kit></head><body><main><svg aria-label="A vise"><rect fill="#4a5568"/><rect fill="#4a5568"/><rect fill="#e53e3e"/></svg></main></body></html>';
                state.toolPlan = [[['visual_explainer_render', { page: tinted, title: 'Tinted' }]], [['visual_explainer_change', { change: [{ find: '#4a5568', replace: 'var(--app-neutral)', all: true }, { find: '#e53e3e', replace: 'var(--app-error)' }] }]]];
                await send(chat.id, { content: 'tint it' });
                const said = state.chatCalls.at(-1).messages.filter((message) => message.role === 'tool').map((message) => message.content);
                expect(said[0]).toMatch(/^FAILED \(attempt 1 of 8\): ✗ colours: 3 fixed colours \(#4a5568, #e53e3e\) stay the same in every theme\. Replace each with one of the app's variables/);
                expect(said[1]).toMatch(/^Rendered and showed "Tinted"/);
                expect(uploaded.filter((one) => one.where === '/root/work/page.src.html').at(-1).text).toContain('<rect fill="var(--app-neutral)"/><rect fill="var(--app-neutral)"/><rect fill="var(--app-error)"/>');

                // A long page is shown whole to the person but sent back to the model as one line.
                body = 'x'.repeat(8000);
                renders = 1;
                state.toolPlan = [[['visual_explainer_render', { page: source, title: 'Long page' }]]];
                await send(chat.id, { content: 'a longer one' });
                state.toolPlan = [];
                state.chatCalls.length = 0;
                await send(chat.id, { content: 'thanks' });
                const history = state.chatCalls[0].messages.filter((message) => message.role === 'assistant').map((message) => message.content).join('\n');
                expect(history).toMatch(/\[Shown here: "Long page", a page of [\d,]+ characters, not repeated\.\]/);
                expect(history).not.toContain('x'.repeat(8000));
                expect(history).toContain('title="Cache reads"');

                // With sandboxes set up it lacks nothing; without them it is not offered and says it needs commands.
                const lacks = async () => (await get('/skills')).data.skills.find((skill) => skill.id === 'explainer-visual-explainer').needs;
                expect(await lacks()).toEqual([]);
                delete process.env.SANDBOX_SNAPSHOT;
                state.chatCalls.length = 0;
                await send(chat.id, { content: 'hello' });
                expect(state.toolsSeen.at(-1).some((tool) => tool.function.name === 'visual_explainer_render')).toBe(false);
                expect(await lacks()).toEqual(['commands']);
                expect((await get('/skills')).data.skills.find((skill) => skill.id === 'richmd-rich-md-first').needs).toEqual([]);
            } finally {
                setSandboxClient(null);
                delete process.env.SANDBOX_API_KEY;
                delete process.env.SANDBOX_WORKSPACE_ID;
                delete process.env.SANDBOX_SNAPSHOT;
            }
        });

        test('an office skill\'s own scripts run as a program in the sandbox, beside the skill\'s files, and what they make is saved in the person\'s own folder', async () => {
            const uploads = [];
            const lines = [];
            process.env.SANDBOX_API_KEY = 'rnd_test';
            process.env.SANDBOX_WORKSPACE_ID = 'tea-test';
            process.env.SANDBOX_SNAPSHOT = 'mollama-skills';
            setSandboxClient({
                create: async () => ({ id: 'sbx-office', status: 'running' }),
                exec: async (id, line) => {
                    lines.push(line);
                    const events = line.includes('timeout') ? [{ type: 'output', stream: 'stdout', data: 'Found 2 fields\n' }, { type: 'exit', exit_code: 0 }]
                        : line.startsWith('cd /root/work && find') ? [{ type: 'output', stream: 'stdout', data: 'fields.json\n' }, { type: 'exit', exit_code: 0 }]
                            : [{ type: 'exit', exit_code: 0 }];
                    return (async function* () { yield* events; })();
                },
                upload: async () => {},
                download: async () => ({ data: Buffer.from('{"a":1}') }),
                terminate: async () => {}
            });
            setFilesFetch(async (url, options) => {
                if (!String(url).endsWith('/files/upload')) return fakeFilesystemOne(url, options);
                uploads.push({ folder: options.body.get('basePath'), paths: options.body.get('relativePaths') });
                return json(201, { success: true });
            });
            try {
                const chat = await newChat({ model: 'qwen2.5-coder:7b', skills: ['anthropic-pdf'] });
                const turn = async (input) => {
                    state.toolPlan = [[['run_program', input]]];
                    state.chatCalls = [];
                    const pending = send(chat.id, { content: 'check the form' });
                    for (let tries = 0; tries < 200 && !waitingPermissions().some((waiting) => waiting.chatId === chat.id); tries += 1) await wait(25);
                    await post(`/chats/${chat.id}/permission`, { id: waitingPermissions().find((one) => one.chatId === chat.id).id, answer: 'once' });
                    await pending;
                    return state.chatCalls[1].messages.at(-1).content;
                };
                const work = { language: 'bash', code: 'python /root/skills/pdf/scripts/extract_form_field_info.py report.pdf fields.json', files: ['/docs/report.pdf'] };

                // There is no script function of its own any more: run_program is offered, and says where the skill's files are.
                const told = await turn(work);
                const names = state.chatCalls[0].tools.map((tool) => tool.function.name);
                expect(names).toContain('run_program');
                expect(names.some((name) => name.endsWith('_script'))).toBe(false);
                expect(state.chatCalls[0].tools.find((tool) => tool.function.name === 'run_program').function.description).toContain('PDF in /root/skills/pdf');
                expect(lines.find((line) => line.includes('timeout'))).toMatch(/timeout -k 5 300 bash \/root\/job\/main\.sh$/);
                expect(told).toMatch(/It printed:\nFound 2 fields/);
                // Saved beside the file it was given, or, for a folder the model names, inside the person's own folder.
                expect(uploads.at(-1)).toEqual({ folder: '/docs', paths: '["fields.json"]' });
                expect(await turn({ ...work, save_to: '/Gearbox' })).toMatch(/Saved in \/[a-z0-9]+\/Gearbox: fields\.json\./);
                expect(uploads.at(-1).folder).toMatch(/^\/[a-z0-9]+\/Gearbox$/);

                // With sandboxes set up the skill lacks nothing.
                expect((await get('/skills')).data.skills.find((skill) => skill.id === 'anthropic-pdf').needs).not.toContain('commands');
            } finally {
                await releaseSandboxes();
                setSandboxClient(null);
                setFilesFetch(fakeFilesystemOne);
                delete process.env.SANDBOX_API_KEY;
                delete process.env.SANDBOX_WORKSPACE_ID;
                delete process.env.SANDBOX_SNAPSHOT;
            }
        });

        test('what a model draws is checked by rule, and it is told why and given one chance to put it right', async () => {
            const page = (name) => COMPONENT_PAGES.find((one) => one.name === name).text;
            const block = (inside) => ['Here you go:', '', '```component', inside, '```'].join('\n');
            const bad = block('<Card>\n<Grid>\n<Typography>Engine</Typography>\n</Grid>\n<FloatingActionButton />\n<Video src="engine.mp4" />\n</Card>');
            const good = block('<Card>\n<Typography>Engine</Typography>\n</Card>');

            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.chatCalls.length = 0;
            state.replyPlan = [bad, good];
            const { events: list } = await send(chat.id, { content: 'show the engine' });

            // The same model is asked once more, with the reasons and the pages of the components it used.
            expect(state.chatCalls).toHaveLength(2);
            expect(state.chatCalls[1].model).toBe(state.chatCalls[0].model);
            const [wrote, told] = state.chatCalls[1].messages.slice(-2);
            expect(wrote).toEqual({ role: 'assistant', content: bad });
            expect(told.role).toBe('user');
            expect(told.content).toMatch(/^The chat could not draw part of your reply:\n- "Grid" is not a component\. The components are: Audio, Badge, /);
            expect(told.content).toContain('\n- FloatingActionButton needs the attribute "icon".');
            expect(told.content).toContain('\n- Video: src must be a full https address of a real file, not "engine.mp4". Do not make an address up.');
            // The pages come smallest first, as many as fit a small model: here all but the long Card page.
            for (const name of ['Typography', 'FloatingActionButton', 'Video']) expect(told.content).toContain(page(name));
            expect(told.content).not.toContain(page('Flow'));
            expect(told.content.endsWith('Write your whole reply again with this put right. Do not mention this correction.')).toBe(true);

            // The person is shown only the corrected reply, and that a correction was made.
            const reply = list.at(-1).reply;
            expect(reply.content).toBe(good);
            expect(reply.steps.map(({ tool, input }) => ({ tool, input: input.slice(0, 27) }))).toEqual([{ tool: 'Drawing check', input: '"Grid" is not a component. ' }]);
            expect(list.some((event) => event.type === 'replace' && event.text === '')).toBe(true);
            expect(list.filter((event) => event.type === 'note').map((event) => event.text)).toEqual(['Correcting what it drew…', '']);
            // Neither the first attempt nor the correction is kept in the chat.
            const kept = (await get(`/chats/${chat.id}`)).data.chat.messages;
            expect(kept.map((message) => message.role)).toEqual(['user', 'assistant']);
            expect(kept[1].content).toBe(good);

            // One chance only: a second attempt that is still wrong is left as written.
            state.chatCalls.length = 0;
            state.replyPlan = [bad, bad];
            const again = await send(chat.id, { content: 'once more' });
            expect(state.chatCalls).toHaveLength(2);
            expect(again.events.at(-1).reply.content).toBe(bad);

            // A second attempt that says nothing is not shown in place of the first.
            state.chatCalls.length = 0;
            state.replyPlan = [bad, ''];
            const empty = await send(chat.id, { content: 'and again' });
            expect(state.chatCalls).toHaveLength(2);
            expect(empty.events.at(-1).reply.content).toBe(bad);

            // A reply with nothing wrong, or with no component at all, is not asked again.
            for (const fine of [good, 'An engine burns fuel.', ['```html', '<div>not for the chat to draw</div>', '```'].join('\n')]) {
                state.chatCalls.length = 0;
                state.replyPlan = [fine];
                await send(chat.id, { content: 'next' });
                expect(state.chatCalls, fine).toHaveLength(1);
            }

            // A chat without the Components skill is not checked.
            const plain = await newChat({ model: 'qwen2.5-coder:7b', skills: [] });
            state.chatCalls.length = 0;
            state.replyPlan = [bad];
            await send(plain.id, { content: 'show the engine' });
            expect(state.chatCalls).toHaveLength(1);
            state.replyPlan = [];

            // A wrong value alone is put right from the fault itself, which lists the values: no page is sent, because a
            // small model given a whole page for one word copied the page's example in place of its own diagram.
            const valued = await newChat({ model: 'qwen2.5-coder:7b' });
            const slip = block('<Flow arrange="horizontal">\n<Node id="a" label="Intake" />\n</Flow>');
            state.chatCalls.length = 0;
            state.replyPlan = [slip, slip.replace('horizontal', 'lr')];
            const fixed = await send(valued.id, { content: 'draw the stroke' });
            expect(state.chatCalls).toHaveLength(2);
            expect(state.chatCalls[1].messages.at(-1).content).toBe('The chat could not draw part of your reply as you meant it:\n- Flow: arrange="horizontal" is not a value it takes. arrange takes: lr, tb, grid, circle.\n\nWrite your whole reply again with only this put right, keeping everything else as you wrote it. Do not mention this correction.');
            expect(fixed.events.at(-1).reply.content).toBe(slip.replace('horizontal', 'lr'));
            expect(componentFaults(slip).valuesOnly).toBe(true);
            expect(componentFaults(block('<Flow arrange="horizontal">\n<Node label="Intake" />\n</Flow>')).valuesOnly).toBe(false);
            expect(componentFaults(good).valuesOnly).toBe(false);
            state.replyPlan = [];

            // A wrong value still there after the one correction is dropped, so the component draws with its default.
            const twice = block('<Flow arrange="horizontal">\n<Node id="a" label="Intake" color="blue" />\n</Flow>');
            state.chatCalls.length = 0;
            state.replyPlan = [twice, twice];
            const mended = await send(valued.id, { content: 'draw it again' });
            expect(state.chatCalls).toHaveLength(2);
            expect(mended.events.at(-1).reply.content).toBe(block('<Flow>\n<Node id="a" label="Intake" />\n</Flow>'));
            expect(componentFaults(mended.events.at(-1).reply.content).faults).toEqual([]);
            expect(mendValues(block('<Card borderColor="neutral" padding="md">\n<Typography color="gray">Hi</Typography>\n</Card>'))).toBe(block('<Card padding="md">\n<Typography>Hi</Typography>\n</Card>'));
            expect(mendValues('Plain words with color="gray" stay as they are.')).toBe('Plain words with color="gray" stay as they are.');
            state.replyPlan = [];

            // The rules themselves: what a page, a drawing or code holds is its own; inner tags must have what they need.
            expect(componentFaults(block('<Frame height="300px">\n<div><h1>Hi</h1></div>\n<script>const a = 1 < 2;</script>\n</Frame>')).faults).toEqual([]);
            expect(componentFaults(block('<Image alt="dot"><svg viewBox="0 0 1 1"><circle r="1" /></svg></Image>')).faults).toEqual([]);
            expect(componentFaults(block('<Flow>\n<Node id="a" label="A" />\n<Edge source="a" target="a" />\n</Flow>')).faults).toEqual([]);
            expect(componentFaults(block('<Flow>\n<Node label="A" />\n<Edge source="a" />\n</Flow>')).faults).toEqual(['Node needs the attribute "id".', 'Edge needs the attribute "target".']);
            expect(componentFaults('<Container layout="flex">\n<div>\n<h2>Parts</h2>\n</div>\n</Container>').faults.map((fault) => fault.split('.')[0])).toEqual(['<Container> is written as plain text, so it shows as text and is not drawn', '"div" is not a component', '"h2" is not a component']);
            // Tags written as plain text are caught, and so is a Button with no label; a tag named in a sentence is not.
            expect(componentFaults('Next:\n\n<ButtonGroup>\n  <Button send="More" />\n</ButtonGroup>').faults).toEqual(expect.arrayContaining([expect.stringMatching(/^<ButtonGroup> is written as plain text/), expect.stringMatching(/^A Button holds its label as text/)]));
            expect(componentFaults('Use the <Button> tag for this.').faults).toEqual([]);
            expect(componentFaults(block('<Model3D src="https://example.com/engine.glb" autoRotate />')).faults).toEqual([]);
            expect(componentFaults(block('<ProgressBar label="Done" />')).faults).toEqual(['ProgressBar needs the attribute "value".']);
            // A value a component does not take is caught, and the fault names the values it does take, as its page lists them.
            expect(componentFaults(block('<Flow arrange="horizontal" background="white">\n<Node id="a" label="A" color="blue" shape="rectangle" />\n<Node id="b" label="B" color="blue" />\n<Edge source="a" target="b" arrow="true" />\n</Flow>')).faults).toEqual([
                'Flow: arrange="horizontal" is not a value it takes. arrange takes: lr, tb, grid, circle.',
                'Flow: background="white" is not a value it takes. background takes: dots, lines, cross, none.',
                'Node: color="blue" is not a value it takes. color takes: primary, secondary, tertiary, success, warning, error, neutral, surface, background.',
                'Edge: arrow="true" is not a value it takes. arrow takes: filled, open, none.'
            ]);
            expect(componentFaults(block('<Flow arrange="tb" background="none" height="400">\n<Node id="a" label="A" color="success" shape="diamond" size="2xl" width="220" />\n<Edge source="a" target="a" type="step" arrow="open" dashed />\n</Flow>')).faults).toEqual([]);
            expect(componentFaults(block('<Flow>\n<Node id="a" width="220px" />\n</Flow>')).faults).toEqual(['Node: width="220px" must be a number with no unit.']);
            expect(componentFaults(block('<Card layout="grid" columns="auto" gap="md" padding="none" shadow bordered="true" backgroundColor="surface">\n<Typography size="4xl" weight="black" color="muted" as="h2">Hi</Typography>\n<Badge color="green">New</Badge>\n</Card>')).faults).toEqual(['Badge: color="green" is not a value it takes. color takes: default, primary, secondary, tertiary, success, warning, error.']);
            // What a page describes in words is not checked, nor is a list the page leaves open.
            expect(componentFaults(block('<Editor mode="code" language="brainfuck">+++</Editor>')).faults).toEqual([]);
            expect(componentFaults(block('<Editor mode="slides">x</Editor>')).faults).toEqual(['Editor: mode="slides" is not a value it takes. mode takes: markdown, document, code.']);
            expect(componentFaults(block('<Container layout="flex" width="50%" columns="3">\n<Button send="Go" size="xs" variant="ghost" width="120px">Go</Button>\n<Icon name="FiCheck" size="2xl" />\n</Container>')).faults).toEqual([]);
            // A block that holds program code or plain words, as some models write, is caught as well.
            expect(componentFaults(block('import { gear } from "kernel.js";\ngear({ teeth: 12 });')).faults).toEqual(['A component block holds only component tags, and one of yours holds something else. Program code goes in an ordinary code fence, and words go outside the block.']);
            expect(componentFaults(block('Here is the panel you asked for.')).faults).toHaveLength(1);
            expect(componentFaults(block('\n  <Badge>Done</Badge>')).faults).toEqual([]);
        });

        test('a reply may use as many tools as it needs, and a call repeated with the same input is not run again', async () => {
            await withKey(async () => {
                // Fourteen rounds, the last with six calls at once: every one runs and tools stay on offer throughout.
                state.toolPlan = [...Array.from({ length: 13 }, (_, index) => [['web_search', { query: `duck model ${index}` }]]), Array.from({ length: 6 }, (_, index) => ['web_search', { query: `goose model ${index}` }])];
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                const { events: list } = await send(chat.id, { content: 'find a duck model' });
                expect(state.searches).toHaveLength(19);
                expect(state.chatCalls).toHaveLength(15);
                expect(state.chatCalls.every((call) => Array.isArray(call.tools))).toBe(true);
                expect(list.at(-1).type).toBe('done');

                // The same search twice: the second is answered from the first, with a note to move on.
                state.searches.length = 0;
                state.chatCalls.length = 0;
                state.toolPlan = [[search], [search]];
                await send(chat.id, { content: 'and again' });
                expect(state.searches).toHaveLength(1);
                expect(state.chatCalls).toHaveLength(3);
                expect(state.chatCalls[2].messages.at(-1)).toMatchObject({ role: 'tool', content: expect.stringContaining('You already called web_search with the same input') });
            });
        });
    });

    describe('Model picker data', () => {
        test('installed models carry a fit badge and whether they are ready now', async () => {
            state.running = [{ name: 'qwen2.5-coder:7b', size: 100, size_vram: 100 }];
            const models = (await get('/models')).data.models;
            const loaded = models.find((model) => model.name === 'qwen2.5-coder:7b');
            const idle = models.find((model) => model.name === 'custom-thing:latest');
            expect(loaded).toMatchObject({ ready: true, canChat: true });
            expect(loaded.fit).toMatchObject({ fits: expect.any(Boolean), label: expect.any(String) });
            expect(idle.ready).toBe(false);
        });
    });

    describe('Files from FilesystemOne', () => {
        test('a model can look through the person\'s files and read one without asking, and each step keeps what came back', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            state.toolPlan = [[['list_my_files', { folder: '/docs' }], ['read_my_file', { path: '/docs/brief.md' }], ['read_my_file', { path: '/docs/missing.md' }]]];
            state.chatCalls = [];
            const { events } = await send(chat.id, { content: 'what does my brief say?' });
            state.toolPlan = [];
            expect(events.some((event) => event.type === 'permission')).toBe(false);
            const told = state.chatCalls[1].messages.filter((message) => message.role === 'tool').map((message) => message.content);
            expect(told[0]).toContain('file /docs/brief.md (1 KB)');
            expect(told[0]).toContain('folder /docs');
            expect(told[1]).toBe('brief.md:\n\nThe client wants a harbour survey by June.');
            expect(told[2]).toMatch(/^Nothing was read: /);
            expect(events.filter((event) => event.type === 'toolAnswer').map((event) => event.answer)).toEqual(told);
            const stored = (await Chat.findById(chat.id)).messages.at(-1).steps;
            expect(stored.map((step) => [step.tool, step.input, step.failed])).toEqual([['List files', '/docs', null], ['Read a file', '/docs/brief.md', null], ['Read a file', '/docs/missing.md', 'failed']]);
            expect(stored[1].answer).toBe(told[1]);
        });

        test('browse passes the caller’s own sign-in through', async () => {
            const response = await get('/files/browse?path=/');
            expect(response.status).toBe(200);
            expect(response.data).toMatchObject({ path: '/', parent: null });
            expect(response.data.entries).toEqual([
                { name: 'docs', path: '/docs', type: 'folder', size: 0, updatedAt: null },
                { name: 'brief.md', path: '/docs/brief.md', type: 'file', fileType: 'text', size: 42, updatedAt: null }
            ]);

            const mine = client.cookieJar.getCookieStringSync(client.baseURL).match(/accessToken=([^;]+)/)[1];
            expect(filesCalls[0].url).toMatch(/^http:\/\/fs-one\.test\/api\/v1\/files\/directory\/contents\?filePath=%2F/);
            expect(filesCalls[0].cookie).toContain(`accessToken=${mine}`);

            await testStartup.loginAsUser('owner');
            await get('/files/browse?path=/docs');
            const theirs = client.cookieJar.getCookieStringSync(client.baseURL).match(/accessToken=([^;]+)/)[1];
            expect(theirs).not.toBe(mine);
            expect(filesCalls[1].cookie).toContain(`accessToken=${theirs}`);
        });

        test('needs sign-in', async () => {
            client.clearCookies();
            client.authenticatedAs = null;
            expect((await get('/files/browse?path=/')).status).toBe(401);
            expect(filesCalls).toHaveLength(0);
        });

        test('a folder FilesystemOne refuses stays refused', async () => {
            const response = await get('/files/browse?path=/private');
            expect(response.status).toBe(404);
            expect(response.data).toMatchObject({ code: 'FILE_NOT_FOUND' });
        });

        test('a file FilesystemOne refuses stays refused', async () => {
            const response = await get('/files/text?path=/private/secret.md');
            expect(response.status).toBe(404);
            expect(response.data).toMatchObject({ code: 'FILE_NOT_FOUND' });
            const chat = await newChat();
            expect((await post(`/chats/${chat.id}/attachments`, { path: '/private/secret.md' })).status).toBe(404);
        });

        test('reads a text file with its size against the model', async () => {
            const response = await get('/files/text?path=/docs/brief.md&model=qwen2.5-coder:7b');
            expect(response.data).toMatchObject({
                name: 'brief.md', path: '/docs/brief.md', text: 'The client wants a harbour survey by June.', capacityTokens: 32768, fits: true
            });
        });

        test('attaches a text file and a PDF from FilesystemOne as copies', async () => {
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            expect((await post(`/chats/${chat.id}/attachments`, { path: '/docs/brief.md' })).status).toBe(201);
            const second = await post(`/chats/${chat.id}/attachments`, { path: '/docs/report.pdf' });
            expect(second.data.chat.pendingAttachments.map((file) => [file.name, file.source, file.path])).toEqual([
                ['brief.md', 'fs-one', '/docs/brief.md'],
                ['report.pdf', 'fs-one', '/docs/report.pdf']
            ]);

            fsFiles['/docs/brief.md'].content = 'CHANGED AFTERWARDS';
            await send(chat.id, { content: 'Compare them.' });
            const sent = state.chatCalls[0].messages[0].content;
            expect(sent).toContain('harbour survey by June');
            expect(sent).toContain('Dredging costs rose in March');
            expect(sent).not.toContain('CHANGED AFTERWARDS');
            fsFiles['/docs/brief.md'].content = 'The client wants a harbour survey by June.';
        });

        test('an image is refused in plain words', async () => {
            const response = await get('/files/text?path=/docs/photo.png');
            expect(response.status).toBe(415);
            expect(response.data).toMatchObject({ code: 'FILE_UNREADABLE' });
        });

        test('an oversized file is refused', async () => {
            fsFiles['/docs/huge.txt'] = { type: 'binary', bytes: Buffer.alloc(MAX_ATTACHMENT_BYTES + 10, 'a') };
            const response = await get('/files/text?path=/docs/huge.txt');
            delete fsFiles['/docs/huge.txt'];
            expect(response.status).toBe(413);
            expect(response.data).toMatchObject({ code: 'FILE_TOO_LARGE' });
        }, 30000);

        test('a FilesystemOne that is waking up is asked again until it answers', async () => {
            setFilesWakeMs(5000, 10);
            try {
                state.filesWaking = 2;
                const response = await get('/files/browse?path=/');
                expect(response.status).toBe(200);
                expect(response.data.entries.length).toBeGreaterThan(0);
                expect(state.filesWaking).toBe(0);
            } finally {
                setFilesWakeMs();
                state.filesWaking = 0;
            }
        });

        test('FilesystemOne being down gives a plain message and chat still works', async () => {
            state.filesDown = true;
            setFilesWakeMs(0);
            for (const response of [await get('/files/browse?path=/'), await get('/files/text?path=/docs/brief.md')]) {
                expect(response.status).toBe(503);
                expect(response.data).toMatchObject({ code: 'FILES_DOWN' });
                expect(response.data.message).toMatch(/FilesystemOne may still be starting up/);
                expect(response.data.action).toMatch(/Try again in a minute/);
            }
            setFilesWakeMs();
            const chat = await newChat({ model: 'qwen2.5-coder:7b' });
            expect((await send(chat.id, { content: 'still here?' })).response.status).toBe(200);
        });

        test('saves text into a folder with the caller’s sign-in', async () => {
            const response = await post('/files/save', { folder: '/docs', name: 'chat.md', content: '# Chat' });
            expect(response.status).toBe(201);
            expect(response.data.path).toBe('/docs/chat.md');
            const call = filesCalls[0];
            expect(call.method).toBe('POST');
            expect(JSON.parse(call.body)).toEqual({ filePath: '/docs/chat.md', content: '# Chat', onConflict: 'rename' });
            expect(call.cookie).toContain(`csrfToken=${call.csrf}`);

            // A folder that is not there yet is made, each missing level below the top, and the file saved once more.
            filesCalls = [];
            const fresh = await post('/files/save', { folder: '/docs/fresh/notes', name: 'n.md', content: 'x' });
            expect(fresh.status).toBe(201);
            expect(fresh.data.path).toBe('/docs/fresh/notes/n.md');
            expect(filesCalls.filter((made) => made.url.endsWith('/directory')).map((made) => JSON.parse(made.body).dirPath)).toEqual(['/docs/fresh', '/docs/fresh/notes']);
            madeDirs.clear();
        });

        test('a file a reply showed from the web is fetched by the server and saved into a folder, and a model can save one too once allowed', async () => {
            const uploads = [];
            const fetched = [];
            const before = setRemoteTransport({
                lookup: async () => [{ address: '93.184.216.34', family: 4 }],
                request: async (url) => {
                    fetched.push(url.href);
                    return { status: 200, headers: { 'content-type': 'image/png' }, stream: Readable.from([Buffer.from('png-bytes')]) };
                }
            });
            setFilesFetch(async (url, options) => {
                if (!String(url).endsWith('/files/upload')) return fakeFilesystemOne(url, options);
                uploads.push({ folder: options.body.get('basePath'), paths: options.body.get('relativePaths'), conflict: options.body.get('onConflict'), text: await options.body.get('files').text() });
                return new Response(JSON.stringify({ success: true }), { status: 201, headers: { 'Content-Type': 'application/json' } });
            });
            try {
                // From the Save button: the address is fetched here, with the usual checks, and uploaded without overwriting.
                const response = await post('/files/save-address', { folder: '/docs', name: 'duck.png', url: 'https://models.example/duck.png' });
                expect(response.status).toBe(201);
                expect(response.data.path).toBe('/docs/duck.png');
                expect(fetched).toEqual(['https://models.example/duck.png']);
                expect(uploads).toEqual([{ folder: '/docs', paths: '["duck.png"]', conflict: 'rename', text: 'png-bytes' }]);
                // Only https addresses, and only a plain file name.
                expect((await post('/files/save-address', { folder: '/docs', name: 'duck.png', url: 'http://models.example/duck.png' })).status).toBe(400);
                expect((await post('/files/save-address', { folder: '/docs', name: '../duck.png', url: 'https://models.example/duck.png' })).status).toBe(400);

                // From a model: the file is made ready and offered to the person, and the reply is not held up.
                const chat = await newChat({ model: 'qwen2.5-coder:7b' });
                state.toolPlan = [[['save_to_files', { folder: '/docs', name: 'found.png', address: 'https://models.example/found.png' }]]];
                state.chatCalls = [];
                const before2 = uploads.length;
                const { events } = await send(chat.id, { content: 'save that picture' });
                expect(events.some((event) => event.type === 'permission')).toBe(false);
                expect(uploads).toHaveLength(before2);
                const saveOf = async (id) => (await get(`/chats/${id}`)).data.chat.messages.at(-1).steps[0].save;
                const offer = await saveOf(chat.id);
                expect(offer).toMatchObject({ names: ['found.png'], state: 'waiting' });
                expect((await post(`/chats/${chat.id}/saves/${offer.id}`, { answer: 'maybe' })).status).toBe(400);
                expect((await post(`/chats/${chat.id}/saves/${'a'.repeat(16)}`, { answer: 'save' })).status).toBe(404);
                expect((await post(`/chats/${chat.id}/saves/${offer.id}`, { answer: 'save' })).data).toMatchObject({ state: 'saved' });
                expect(await saveOf(chat.id)).toMatchObject({ state: 'saved' });
                // Answered once.
                expect((await post(`/chats/${chat.id}/saves/${offer.id}`, { answer: 'save' })).status).toBe(404);
                // A folder a model names goes inside the person's own folder, where they can see it, and the model is
                // told the full path.
                const home = uploads.at(-1).folder.replace(/\/docs$/, '');
                expect(home).toMatch(/^\/[a-z0-9]+$/);
                expect(events.find((event) => event.type === 'tool')).toMatchObject({ tool: 'Save to files', input: `${home}/docs/found.png` });
                expect(uploads.at(-1)).toMatchObject({ folder: `${home}/docs`, paths: '["found.png"]' });
                expect(state.chatCalls[1].messages.at(-1).content).toBe(`${home}/docs/found.png is ready. The user is being asked whether to save it; you need not wait. Go on, and do not say it is saved.`);

                // A folder already in their home, or one climbing out of it, stays inside it.
                for (const [folder, where] of [[`${home}/Gearbox/`, `${home}/Gearbox`], ['/../Gearbox', `${home}/Gearbox`], ['/', home]]) {
                    state.toolPlan = [[['save_to_files', { folder, name: 'found.png', address: 'https://models.example/found.png' }]]];
                    await send(chat.id, { content: 'save it again' });
                    const next = await saveOf(chat.id);
                    expect(next.folder).toBe(where);
                    await post(`/chats/${chat.id}/saves/${next.id}`, { answer: 'save' });
                    expect(uploads.at(-1).folder).toBe(where);
                }
                // Not saved, and never offered again; always, and the next one is saved at once.
                const turnOf = async (answer) => {
                    state.toolPlan = [[['save_to_files', { folder: '/docs', name: 'found.png', address: 'https://models.example/found.png' }]]];
                    await send(chat.id, { content: 'save it again' });
                    const next = await saveOf(chat.id);
                    if (next && answer) await post(`/chats/${chat.id}/saves/${next.id}`, { answer });
                    return next;
                };
                const count = uploads.length;
                await turnOf('no');
                expect(uploads).toHaveLength(count);
                expect(await saveOf(chat.id)).toMatchObject({ state: 'dropped' });
                await turnOf('always');
                expect(await turnOf(null)).toBeUndefined();
                expect(uploads).toHaveLength(count + 2);
                // Another person cannot answer for this one.
                const other = await newChat({ model: 'qwen2.5-coder:7b' });
                state.toolPlan = [[['save_to_files', { folder: '/docs', name: 'found.png', content: 'x' }]]];
                await send(other.id, { content: 'save it' });
                const theirs = await saveOf(other.id);
                await testStartup.loginAsUser('creator');
                expect((await post(`/chats/${other.id}/saves/${theirs.id}`, { answer: 'save' })).status).toBe(404);
                await testStartup.loginAsUser('user');
            } finally {
                setRemoteTransport(before);
                setFilesFetch(fakeFilesystemOne);
                state.toolPlan = [];
            }
        });

        test('a folder that cannot be written to is said plainly', async () => {
            const response = await post('/files/save', { folder: '/locked', name: 'chat.md', content: '# Chat' });
            expect(response.status).toBe(403);
            expect(response.data).toMatchObject({ code: 'FILE_NOT_SAVED' });
        });

        test('rejects a path that is not absolute', async () => {
            expect((await get('/files/browse?path=docs')).status).toBe(400);
            expect((await get('/files/text?path=/docs//brief.md')).status).toBe(400);
            expect(filesCalls).toHaveLength(0);
        });
    });

    describe('Arena runs', () => {
        let device;
        const MODEL = 'qwen2.5-coder:7b';
        const lastOf = (request) => String(request.messages.at(-1)?.content || '');
        const verdict = (id, value, reasons, notes = []) => `I read it. \`\`\`json ${JSON.stringify({ reviews: [{ step: id, verdict: value, reasons }], notes })} \`\`\``;
        const project = async (plan, extra = {}) => (await post('/arena/projects', { name: 'Refund policy', plan, master: { model: MODEL, device, skills: '', guided: true }, messages: [{ from: 'person', text: 'Write a refund policy for a small shop.' }], ...extra })).data.project;
        const finished = async (runId) => {
            for (let tries = 0; tries < 400; tries += 1) {
                const { data } = await get(`/arena/runs/${runId}`);
                if (!['running', 'stopping', 'answering'].includes(data.run.status)) return data.run;
                await wait(25);
            }
            throw new Error('The run did not finish');
        };
        beforeEach(async () => {
            await testStartup.loginAsUser('admin');
            await get('/devices');
            device = String((await Device.findOne({ kind: 'local', service: 'ai-base' }))._id);
        });
        afterEach(() => { state.answerFor = null; state.loadHold = false; });

        test('reads a plan: steps with their role, computer, model and permissions, connectors with their send-back limit, and groups', () => {
            const { steps, links, groups } = arenaPlan('<Flow>\n  <Group id="g" label="Writing" />\n  <Node id="a" label="**Draft it**&#10;Write it." role="writer" device="d1" model="m1" skills="x,y" permissions="read,save" />\n  <Node id="b" label="Check" role="critic" device="d1" model="m2" changes="true" />\n  <Edge source="a" target="b" sendback="1" review="true" />\n  <Edge source="a" target="g" />\n</Flow>');
            expect(steps).toEqual([
                expect.objectContaining({ id: 'a', name: 'Draft it', instructions: '**Draft it**\nWrite it.', role: 'writer', acts: 'worker', group: 'g', device: 'd1', model: 'm1', skills: ['x', 'y'], permissions: ['read', 'save'], after: [] }),
                expect.objectContaining({ id: 'b', acts: 'reviewer', group: null, permissions: ['act'], after: ['a'] })
            ]);
            expect(links).toEqual([{ from: 'a', to: 'b', review: true, sendBack: 1, passes: 'full' }]);
            expect(groups).toEqual([{ id: 'g', name: 'Writing', most: null, computer: null, minutes: null }]);
        });

        test('a plan runs in connector order: the master reviews each result, work goes back at most as the connector says, notes reach later steps, then the master answers', async () => {
            await testStartup.loginAsUser('admin');
            const plan = `<Flow>\n  <Node id="draft" label="**Draft**&#10;Write a short refund policy." role="writer" device="${device}" model="${MODEL}" />\n  <Node id="edit" label="**Edit**&#10;Tighten the policy." role="editor" device="${device}" model="${MODEL}" />\n  <Edge source="draft" target="edit" sendback="1" />\n</Flow>`;
            const asked = [];
            state.answerFor = (request) => {
                const last = lastOf(request);
                if (last.startsWith('REVIEW.')) {
                    const id = last.match(/STEP "([^"]+)"/)[1];
                    asked.push(`review:${id}`);
                    return id === 'draft' ? verdict(id, 'send_back', 'It needs the 30 day window.', ['Say 30 days.']) : verdict(id, 'accept', 'Clear and complete.');
                }
                if (last.startsWith('ALL STEPS ARE DONE')) { asked.push('final'); return 'Refunds within 30 days, no questions asked.'; }
                if (last.startsWith('Your result was sent back')) { asked.push('again:draft'); return 'Draft two with 30 days.'; }
                const step = last.match(/YOUR STEP: (\w+)/)?.[1];
                asked.push(`work:${step}`);
                return step === 'Draft' ? 'Draft one.' : 'The edited policy.';
            };
            const made = await project(plan);
            const started = await post(`/arena/projects/${made.id}/runs`, {});
            expect(started.status).toBe(201);
            const run = await finished(started.data.run.id);
            expect(asked).toEqual(['work:Draft', 'review:draft', 'again:draft', 'review:draft', 'work:Edit', 'review:edit', 'final']);
            expect(run.status).toBe('done');
            expect(run.final).toBe('Refunds within 30 days, no questions asked.');
            const draft = run.steps.find((step) => step.id === 'draft');
            expect(draft).toMatchObject({ state: 'done', tries: 2, accepted: false, result: 'Draft two with 30 days.', reviewer: 'master' });
            expect(draft.log.map((entry) => entry.kind)).toEqual(['draft', 'review', 'draft', 'kept']);
            expect(run.steps.find((step) => step.id === 'edit')).toMatchObject({ state: 'done', accepted: true });
            expect(run.notes.map((note) => note.text)).toContain('Say 30 days.');
            // The editor was handed the draft, marked as not fully accepted, with the run's notes.
            const editCall = state.chatCalls.find((request) => lastOf(request).includes('YOUR STEP: Edit'));
            expect(lastOf(editCall)).toContain('[Draft: by qwen2.5-coder:7b, kept without being fully accepted]\nDraft two with 30 days.');
            expect(lastOf(editCall)).toContain('- Say 30 days.');
            // The chats the Arena answered in are never listed with the person's chats; the project shows it ran.
            const listed = (await get('/chats')).data.chats.map((chat) => chat.title);
            expect(listed.some((title) => title.startsWith('Arena · '))).toBe(false);
            expect((await get(`/arena/projects/${made.id}`)).data.project).toMatchObject({ phase: 'ran', running: null });
            expect((await get(`/arena/projects/${made.id}/runs`)).data.runs).toHaveLength(1);
        });

        test('a reviewer step connected after a step reviews it instead of the master, and a group\'s manager reviews its own steps', async () => {
            await testStartup.loginAsUser('admin');
            const plan = `<Flow>\n  <Group id="g" label="Research" />\n  <Node id="find" label="Find sources" role="researcher" device="${device}" model="${MODEL}" group="g" />\n  <Node id="lead" label="Lead the research" role="manager" device="${device}" model="${MODEL}" group="g" />\n  <Node id="write" label="Write it up" role="writer" device="${device}" model="${MODEL}" />\n  <Node id="check" label="Check the facts" role="fact-checker" device="${device}" model="${MODEL}" />\n  <Edge source="find" target="write" />\n  <Edge source="write" target="check" />\n</Flow>`;
            const reviewers = [];
            state.answerFor = (request) => {
                const last = lastOf(request);
                const system = String(request.messages[0]?.content || '');
                if (last.startsWith('REVIEW.')) {
                    const id = last.match(/STEP "([^"]+)"/)[1];
                    reviewers.push([id, system.includes('You review work done by other models') ? 'reviewer' : system.includes('master model') ? 'master' : 'other']);
                    return verdict(id, 'accept', 'Good.');
                }
                if (last.startsWith('ALL STEPS ARE DONE')) return 'The answer.';
                return 'Some work.';
            };
            const made = await project(plan);
            const run = await finished((await post(`/arena/projects/${made.id}/runs`, {})).data.run.id);
            expect(run.status).toBe('done');
            expect(run.steps.find((step) => step.id === 'find').reviewer).toBe('lead');
            expect(run.steps.find((step) => step.id === 'write').reviewer).toBe('check');
            expect(reviewers).toEqual([['find', 'reviewer'], ['write', 'reviewer']]);
        });

        test('a plan that cannot run is refused with the step named, and a third run at once is refused; Stop now ends a run', async () => {
            await testStartup.loginAsUser('admin');
            const missing = await project(`<Flow>\n  <Node id="a" label="Do it" role="writer" device="${device}" />\n</Flow>`);
            const refused = await post(`/arena/projects/${missing.id}/runs`, {});
            expect(refused.status).toBe(400);
            expect(refused.data).toMatchObject({ code: 'ARENA_PLAN', detail: 'Do it: Choose a model for this step.', problems: { a: ['Choose a model for this step.'] } });
            const circle = await project(`<Flow>\n  <Node id="a" label="One" device="${device}" model="${MODEL}" />\n  <Node id="b" label="Two" device="${device}" model="${MODEL}" />\n  <Edge source="a" target="b" />\n  <Edge source="b" target="a" />\n</Flow>`);
            expect((await post(`/arena/projects/${circle.id}/runs`, {})).data.problems.a).toContain('This step waits on itself through a circle of connectors.');
            // A box a model marked as a group is not a group.
            const boxed = await project(`<Flow>\n  <Node id="g" label="Build server" role="group" device="${device}" model="${MODEL}" />\n</Flow>`);
            expect((await post(`/arena/projects/${boxed.id}/runs`, {})).data.problems.g[0]).toMatch(/^This box is marked as a group/);

            state.loadHold = true;
            const plan = `<Flow>\n  <Node id="a" label="Write" role="writer" device="${device}" model="${MODEL}" />\n</Flow>`;
            const first = await project(plan);
            const second = await project(plan);
            const third = await project(plan);
            const one = await post(`/arena/projects/${first.id}/runs`, {});
            expect((await post(`/arena/projects/${first.id}/runs`, {})).data.code).toBe('ARENA_RUNNING');
            const two = await post(`/arena/projects/${second.id}/runs`, {});
            const busy = await post(`/arena/projects/${third.id}/runs`, {});
            expect(busy.status).toBe(409);
            expect(busy.data).toMatchObject({ code: 'ARENA_BUSY', detail: '2 projects are running already. Wait for one to finish, or stop one.' });
            for (const started of [one, two]) {
                expect((await post(`/arena/runs/${started.data.run.id}/stop`, { now: true })).status).toBe(200);
                const run = await finished(started.data.run.id);
                expect(run.status).toBe('stopped');
                expect(run.steps[0].state).toBe('stopped');
            }
            state.loadHold = false;
        });

        test('a run left going when the server stopped picks up from its finished steps', async () => {
            await testStartup.loginAsUser('admin');
            const owner = testStartup.admin.id;
            const plan = `<Flow>\n  <Node id="a" label="First" role="writer" device="${device}" model="${MODEL}" />\n  <Node id="b" label="Second" role="writer" device="${device}" model="${MODEL}" />\n  <Edge source="a" target="b" />\n</Flow>`;
            const made = await project(plan);
            const { steps, links } = arenaPlan(plan);
            const run = await ArenaRun.create({
                owner, project: made.id, number: 1, plan, task: 'Write it.', links, status: 'running', master: { model: MODEL, device, skills: [] },
                steps: steps.map((step) => ({ ...step, state: step.id === 'a' ? 'done' : 'working', tries: 1, accepted: step.id === 'a', result: step.id === 'a' ? 'First result.' : '', log: [], message: '' }))
            });
            state.answerFor = (request) => {
                const last = lastOf(request);
                if (last.startsWith('REVIEW.')) return verdict('b', 'accept', 'Fine.');
                if (last.startsWith('ALL STEPS ARE DONE')) return 'Both parts.';
                return 'Second result.';
            };
            expect(await resumeArenaRuns()).toBe(1);
            const done = await finished(String(run._id));
            expect(done.status).toBe('done');
            expect(done.steps.map((step) => [step.id, step.state, step.result])).toEqual([['a', 'done', 'First result.'], ['b', 'done', 'Second result.']]);
            const work = state.chatCalls.filter((request) => lastOf(request).includes('YOUR STEP:'));
            expect(work).toHaveLength(1);
            expect(lastOf(work[0])).toContain('[First: by qwen2.5-coder:7b, accepted in review]\nFirst result.');
        });


        const flow = (body) => `<Flow>\n${body}\n</Flow>`;
        const node = (id, role, text, extra = '') => `  <Node id="${id}" label="${text}" role="${role}" device="${device}" model="${MODEL}" ${extra}/>`;
        const edge = (from, to) => `  <Edge source="${from}" target="${to}" />`;
        const answering = (work) => (request) => {
            const last = lastOf(request);
            if (last.startsWith('REVIEW.')) return verdict(last.match(/STEP "([^"]+)"/)[1], 'accept', 'Good.');
            if (last.startsWith('ALL STEPS ARE DONE')) return 'The final answer.';
            return work(last);
        };

        test('a checkpoint waits for the person, holding no model, and hands on their answer; turning it down skips what follows', async () => {
            await testStartup.loginAsUser('admin');
            state.answerFor = answering((last) => (last.includes('YOUR STEP: Draft') ? 'The draft.' : 'The edit.'));
            const plan = flow([node('draft', 'writer', 'Draft'), `  <Node id="ok" label="Approve the draft" role="checkpoint" timeout="30" />`, node('edit', 'editor', 'Edit'), edge('draft', 'ok'), edge('ok', 'edit')].join('\n'));
            const made = await project(plan);
            const started = (await post(`/arena/projects/${made.id}/runs`, {})).data.run;
            let run = started;
            for (let tries = 0; tries < 200 && run.steps.find((step) => step.id === 'ok').state !== 'asking'; tries += 1) {
                await wait(25);
                run = (await get(`/arena/runs/${started.id}`)).data.run;
            }
            expect(run.steps.find((step) => step.id === 'ok')).toMatchObject({ state: 'asking', acts: 'checkpoint', timeout: 30 });
            expect((await post(`/arena/runs/${started.id}/steps/edit/answer`, { approve: true })).status).toBe(409);
            expect((await post(`/arena/runs/${started.id}/steps/ok/answer`, { approve: true, text: 'Keep it under 200 words.' })).status).toBe(200);
            run = await finished(started.id);
            expect(run.status).toBe('done');
            expect(lastOf(state.chatCalls.find((request) => lastOf(request).includes('YOUR STEP: Edit')))).toContain('[Approve the draft: from the person, answered by the person]\nKeep it under 200 words.');

            const second = await project(plan);
            const again = (await post(`/arena/projects/${second.id}/runs`, {})).data.run;
            for (let tries = 0; tries < 200 && (await get(`/arena/runs/${again.id}`)).data.run.steps.find((step) => step.id === 'ok').state !== 'asking'; tries += 1) await wait(25);
            await post(`/arena/runs/${again.id}/steps/ok/answer`, { approve: false, text: 'Not this.' });
            const turned = await finished(again.id);
            expect(turned.steps.map((step) => [step.id, step.state])).toEqual([['draft', 'done'], ['ok', 'failed'], ['edit', 'skipped']]);
            expect(turned.status).toBe('partial');
        });

        test('a step set to run for each item does each line of what it was handed, then puts the results together', async () => {
            await testStartup.loginAsUser('admin');
            state.answerFor = answering((last) => {
                if (last.includes('YOUR STEP: List')) return '- apples\n- pears';
                const item = last.match(/THIS ITEM: (\w+)/)?.[1];
                return `About ${item}.`;
            });
            const made = await project(flow([node('list', 'planner', 'List'), node('each', 'writer', 'Describe', 'each="lines" '), edge('list', 'each')].join('\n')));
            const run = await finished((await post(`/arena/projects/${made.id}/runs`, {})).data.run.id);
            expect(run.status).toBe('done');
            expect(run.steps.find((step) => step.id === 'each')).toMatchObject({ each: 'lines', result: '### apples\n\nAbout apples.\n\n### pears\n\nAbout pears.' });
            expect(state.chatCalls.filter((request) => lastOf(request).includes('THIS ITEM:'))).toHaveLength(2);
        });

        test('a group pins its steps to a computer, and a run whose minutes are up stops, keeping what was finished', async () => {
            await testStartup.loginAsUser('admin');
            const pinned = arenaPlan(`<Flow>\n  <Group id="g" label="Team" computer="${device}" most="1" minutes="5" />\n  <Node id="a" label="A" role="writer" model="m" group="g" />\n</Flow>`);
            expect(pinned.groups).toEqual([{ id: 'g', name: 'Team', most: 1, computer: device, minutes: 5 }]);
            expect(pinned.steps[0].device).toBe(device);

            const owner = testStartup.admin.id;
            const plan = flow([node('a', 'writer', 'First'), node('b', 'writer', 'Second'), edge('a', 'b')].join('\n'));
            const made = await project(plan);
            const { steps, links } = arenaPlan(plan);
            const run = await ArenaRun.create({
                owner, project: made.id, number: 1, plan, task: 'Two parts.', links, status: 'running', minutes: 1, startedAt: new Date(Date.now() - 2 * 60000), master: { model: MODEL, device, skills: [] },
                steps: steps.map((step) => ({ ...step, state: step.id === 'a' ? 'done' : 'waiting', tries: step.id === 'a' ? 1 : 0, accepted: step.id === 'a' ? true : null, result: step.id === 'a' ? 'Part one.' : '', log: [], message: '' }))
            });
            await resumeArenaRuns();
            const ended = await finished(String(run._id));
            expect(ended).toMatchObject({ status: 'stopped', message: "The run's 1 minutes ran out, so it stopped; what was finished is kept." });
            expect(ended.steps.map((step) => step.state)).toEqual(['done', 'stopped']);
        });

        test('a finished run holds its files, can be replayed on another model, and can run again from a step; the master may improve a step not started, and an estimate and templates are offered', async () => {
            await testStartup.loginAsUser('admin');
            let edits = 0;
            state.answerFor = (request) => {
                const last = lastOf(request);
                if (last.startsWith('REVIEW.')) {
                    const id = last.match(/STEP "([^"]+)"/)[1];
                    const changes = last.includes('STEPS NOT STARTED YET') ? [{ step: 'edit', instructions: 'Edit it and add a title.' }] : [];
                    return `ok \`\`\`json ${JSON.stringify({ reviews: [{ step: id, verdict: 'accept', reasons: 'Good.' }], notes: [], changes })} \`\`\``;
                }
                if (last.startsWith('ALL STEPS ARE DONE')) return 'Final words.';
                if (last.includes('YOUR STEP: Draft')) return 'Draft words.';
                edits += 1;
                return last.includes('Edit it and add a title.') ? 'Edited with a title.' : 'Edited.';
            };
            const plan = flow([node('draft', 'writer', 'Draft'), node('edit', 'editor', 'Edit'), edge('draft', 'edit')].join('\n'));
            const made = await project(plan);
            const first = await finished((await post(`/arena/projects/${made.id}/runs`, {})).data.run.id);
            expect(first.changes).toEqual([expect.objectContaining({ n: 1, step: 'edit', after: { instructions: 'Edit it and add a title.' }, who: 'the master', undone: false })]);
            expect(first.steps.find((step) => step.id === 'edit').result).toBe('Edited with a title.');
            expect(first.shelf.map((file) => file.name)).toEqual(['draft.md', 'edit.md', 'final-answer.md']);
            expect((await get(`/arena/runs/${first.id}/files?name=final-answer.md`)).data.text).toBe('Final words.');
            expect((await get(`/arena/runs/${first.id}/files?name=nope.md`)).status).toBe(404);
            expect((await post(`/arena/runs/${first.id}/changes/1/undo`, {})).status).toBe(404);

            // Replayed on another model, beside the result it had; the run itself is unchanged.
            expect((await post(`/arena/runs/${first.id}/steps/draft/replay`, { model: 'custom-thing:latest', device })).status).toBe(202);
            let replayed = null;
            for (let tries = 0; tries < 200 && replayed?.state !== 'done'; tries += 1) {
                await wait(25);
                replayed = (await get(`/arena/runs/${first.id}`)).data.run.steps.find((step) => step.id === 'draft').replays[0];
            }
            expect(replayed).toMatchObject({ model: 'custom-thing:latest', state: 'done', result: 'Draft words.' });

            // Again from the edit: the draft is kept, only the edit runs.
            const drafts = state.chatCalls.filter((request) => lastOf(request).includes('YOUR STEP: Draft')).length;
            const second = await finished((await post(`/arena/projects/${made.id}/runs`, { from: first.id, at: 'edit' })).data.run.id);
            expect(second).toMatchObject({ number: 2, status: 'done', from: { run: first.id, number: 1, at: 'edit' } });
            expect(state.chatCalls.filter((request) => lastOf(request).includes('YOUR STEP: Draft')).length).toBe(drafts);
            expect(second.steps.find((step) => step.id === 'draft').log.at(-1).text).toBe('Kept from run 1.');

            const estimate = (await get(`/arena/projects/${made.id}/estimate`)).data.estimate;
            expect(estimate).toMatchObject({ minutes: expect.any(Number), fromEarlierRuns: true, computers: [expect.objectContaining({ device, loads: 1 })] });

            const templates = (await get('/arena/templates')).data.templates;
            expect(templates.map((one) => one.id)).toEqual(expect.arrayContaining(['builtin-writer', 'builtin-research', 'builtin-code', 'builtin-launch', 'builtin-numbers']));
            const fromTemplate = (await post('/arena/projects', { from: 'builtin-launch' })).data.project;
            expect(fromTemplate.name).toBe('Launch copy, with a group manager');
            expect(arenaPlan(fromTemplate.plan).steps.map((step) => [step.id, step.acts, step.group])).toEqual([['post', 'worker', 'launch'], ['email', 'worker', 'launch'], ['lead', 'manager', 'launch']]);
            const saved = (await post('/arena/projects', { name: 'Mine', plan, template: true })).data.project;
            expect((await get('/arena/templates')).data.templates.some((one) => one.id === saved.id && !one.builtIn)).toBe(true);
        });

        test('a connector set to pass a summary hands on the summary the step wrote, and the reviewer still reads the whole result', async () => {
            await testStartup.loginAsUser('admin');
            state.answerFor = answering((last) => (last.startsWith('A later step is handed a summary') ? 'Short: 30 days.' : last.includes('YOUR STEP: Draft') ? 'The long draft about 30 days.' : 'Edited.'));
            const plan = flow([node('draft', 'writer', 'Draft'), node('edit', 'editor', 'Edit'), node('check', 'editor', 'Check'), '  <Edge source="draft" target="edit" passes="summary" />', edge('draft', 'check')].join('\n'));
            const run = await finished((await post(`/arena/projects/${(await project(plan)).id}/runs`, {})).data.run.id);
            expect(run.status).toBe('done');
            expect(run.links[0]).toMatchObject({ from: 'draft', to: 'edit', passes: 'summary' });
            expect(lastOf(state.chatCalls.find((request) => lastOf(request).includes('YOUR STEP: Edit')))).toContain('[Draft: by qwen2.5-coder:7b, accepted in review, as its own summary]\nShort: 30 days.');
            expect(lastOf(state.chatCalls.find((request) => lastOf(request).includes('YOUR STEP: Check')))).toContain('[Draft: by qwen2.5-coder:7b, accepted in review]\nThe long draft about 30 days.');
            expect(lastOf(state.chatCalls.find((request) => lastOf(request).startsWith('REVIEW.') && lastOf(request).includes('STEP "draft"')))).toContain('RESULT:\nThe long draft about 30 days.');
            expect(run.steps.find((step) => step.id === 'draft').result).toBe('The long draft about 30 days.');
        });

        test('reads a program step and what a step does when its computer goes offline', () => {
            const { steps } = arenaPlan('<Flow>\n  <Node id="run" label="Run the tests" role="program" language="node" code="console.log(1)&#10;console.log(2)" minutes="10" device="d1" model="m1" />\n  <Node id="plain" label="Run it" role="program" />\n  <Node id="a" label="Write" role="writer" device="d1" model="m1" offline="move" wait="30" />\n  <Node id="b" label="Edit" role="editor" device="d1" model="m1" offline="sleep" />\n</Flow>');
            expect(steps[0]).toMatchObject({ acts: 'program', language: 'node', code: 'console.log(1)\nconsole.log(2)', minutes: 10, device: '', model: '' });
            expect(steps[1]).toMatchObject({ acts: 'program', language: 'python', code: '', minutes: 5 });
            expect(steps[2]).toMatchObject({ acts: 'worker', offline: 'move', wait: 30, code: null });
            expect(steps[3]).toMatchObject({ offline: null, wait: null });
            expect(arenaPlan('<Flow>\n  <Node id="a" label="A" role="writer" offline="model" />\n  <Node id="b" label="B" role="writer" offline="cloud" wait="5" />\n</Flow>').steps.map((step) => [step.offline, step.wait])).toEqual([['model', null], ['cloud', 5]]);

            // The Cloud model a step moves to: its own family, else the least costly; one that can use tools when it has tools.
            const cloudModels = [{ name: 'zai-org/GLM-5.2', tools: true, costIn: 1, costOut: 2 }, { name: 'Qwen/Qwen3-32B', tools: true, costIn: 0.2, costOut: 0.6 }, { name: 'moonshotai/Kimi-K2.5', tools: false, costIn: 0.1, costOut: 0.5 }];
            expect(arenaCloudChoice({ model: 'qwen3:8b', tools: [] }, cloudModels)).toMatchObject({ name: 'Qwen/Qwen3-32B' });
            expect(arenaCloudChoice({ model: 'llama3.1:8b', tools: [] }, cloudModels)).toMatchObject({ name: 'moonshotai/Kimi-K2.5' });
            expect(arenaCloudChoice({ model: 'llama3.1:8b', tools: ['notion'] }, cloudModels)).toMatchObject({ name: 'Qwen/Qwen3-32B' });
            expect(arenaCloudChoice({ model: 'qwen3:8b', tools: [] }, [])).toBeNull();

        });

        test('a rented computer takes a moved or retried step only while it runs with more than ten minutes left', async () => {
            const base = { user: testStartup.admin.id, price: 131, cost: 100, limit: 1000, minutes: 60, idleMinutes: 30, card: { flavor: 'n3-L40x1', gpu: 'L40' }, machine: { name: 'mollama-test-arena' } };
            const minutesAgo = (minutes) => new Date(Date.now() - minutes * 60000);
            const [plenty, ending, closing] = await Promise.all([
                Rental.create({ ...base, state: 'running', readyAt: minutesAgo(10) }),
                Rental.create({ ...base, state: 'running', readyAt: minutesAgo(55) }),
                Rental.create({ ...base, state: 'ending', readyAt: minutesAgo(10) })
            ]);
            try {
                expect(await arenaRentalReady({ rental: null })).toBe(true);
                expect(await arenaRentalReady({ rental: plenty._id })).toBe(true);
                expect(await arenaRentalReady({ rental: ending._id })).toBe(false);
                expect(await arenaRentalReady({ rental: closing._id })).toBe(false);
            } finally {
                await Rental.deleteMany({ _id: { $in: [plenty._id, ending._id, closing._id] } });
            }
            // With no program of its own, a program step runs the code it was handed: every block in the first runnable language.
            expect(arenaHandedCode(['Here it is.\n```js\nconst a = 1;\n```\nand its tests\n```javascript\nconsole.log(a);\n```\n```python\nprint(1)\n```'])).toEqual({ language: 'node', code: 'const a = 1;\n\nconsole.log(a);' });
            expect(arenaHandedCode(['No code here.', '```text\nnot code\n```'])).toBeNull();
        });

        test('a program step runs in a sandbox with what it was handed, its files go on the shelf and can be saved, and a program that fails fails the step', async () => {
            await testStartup.loginAsUser('admin');
            const plan = flow([node('code', 'coder', 'Write the code'), '  <Node id="run" label="Run it" role="program" />', node('sum', 'summariser', 'Summarise'), edge('code', 'run'), edge('run', 'sum')].join('\n'));
            const made = await project(plan);
            // Without sandboxes a plan with a program step is refused, with the step named.
            const refused = await post(`/arena/projects/${made.id}/runs`, {});
            expect(refused.data).toMatchObject({ code: 'ARENA_PLAN', detail: 'Run it: Programs cannot run here: sandboxes are not set up.' });
            const alone = await project(flow('  <Node id="run" label="Run it" role="program" />'));

            const uploads = [];
            const ended = [];
            let exit = 0;
            process.env.SANDBOX_API_KEY = 'rnd_test';
            process.env.SANDBOX_WORKSPACE_ID = 'tea-test';
            process.env.SANDBOX_SNAPSHOT = 'mollama-skills';
            setSandboxClient({
                create: async () => ({ id: 'sbx-arena', status: 'running' }),
                exec: async (id, line) => {
                    let events = [{ type: 'exit', exit_code: 0 }];
                    if (line.includes('timeout')) events = exit === 0 ? [{ type: 'output', stream: 'stdout', data: 'total 42\n' }, { type: 'exit', exit_code: 0 }] : [{ type: 'output', stream: 'stderr', data: 'AssertionError: 41 != 42\n' }, { type: 'exit', exit_code: 1 }];
                    if (line.includes('find .')) events = [{ type: 'output', stream: 'stdout', data: exit === 0 ? 'out/report.csv\nout/chart.png\n' : '' }, { type: 'exit', exit_code: 0 }];
                    return (async function* () { yield* events; })();
                },
                upload: async (id, where, data) => { uploads.push({ where, data: Buffer.from(data).toString() }); },
                download: async (id, where) => ({ data: where.endsWith('.png') ? Buffer.from([137, 80, 78, 71, 0, 1, 2]) : Buffer.from('a,b\n1,2\n') }),
                terminate: async (id) => { ended.push(id); }
            });
            const saves = [];
            setFilesFetch(async (url, options) => {
                saves.push({ url, form: options.body instanceof FormData, body: typeof options.body === 'string' ? JSON.parse(options.body) : null });
                return new Response(JSON.stringify({ success: true, file: { filePath: typeof options.body === 'string' ? JSON.parse(options.body).filePath : '' } }), { status: 201, headers: { 'Content-Type': 'application/json' } });
            });
            try {
                // A program step with no program and nothing connected into it has nothing to run.
                expect((await post(`/arena/projects/${alone.id}/runs`, {})).data.problems.run).toEqual(['Write its program, or connect a step that writes one into it.']);

                state.answerFor = answering((last) => (last.includes('YOUR STEP: Write the code') ? 'The sum.\n```python\nprint("total", 42)\n```' : 'It printed 42.'));
                const run = await finished((await post(`/arena/projects/${made.id}/runs`, {})).data.run.id);
                expect(run.status).toBe('done');
                expect(uploads.find((one) => one.where === '/root/job/main.py').data).toBe('print("total", 42)');
                expect(uploads.find((one) => one.where === '/root/work/input/code.md').data).toContain('The sum.');
                expect(ended).toEqual(['sbx-arena']);
                const ran = run.steps.find((step) => step.id === 'run');
                expect(ran).toMatchObject({ state: 'done', acts: 'program', accepted: null, result: "total 42\n\nFiles it made, kept on this run's shelf: out/report.csv, out/chart.png.", made: [{ name: 'out/report.csv', size: 8, kept: true }, { name: 'out/chart.png', size: 7, kept: true }] });
                expect(ran.log.map((entry) => [entry.kind, entry.who])).toEqual([['draft', 'the program']]);
                // What the program printed is handed on, marked as a program's, and the master is not asked to review it.
                expect(lastOf(state.chatCalls.find((request) => lastOf(request).includes('YOUR STEP: Summarise')))).toContain('[Run it: printed by a program, not reviewed]\ntotal 42');
                expect(state.chatCalls.some((request) => lastOf(request).startsWith('REVIEW.') && lastOf(request).includes('STEP "run"'))).toBe(false);
                expect(run.shelf.filter((file) => file.kind === 'made')).toEqual([{ name: 'run/out/report.csv', from: 'Run it', kind: 'made', chars: 8, binary: false }, { name: 'run/out/chart.png', from: 'Run it', kind: 'made', chars: 7, binary: true }]);
                expect((await get(`/arena/runs/${run.id}/files?name=${encodeURIComponent('run/out/report.csv')}`)).data.text).toBe('a,b\n1,2\n');
                expect((await get(`/arena/runs/${run.id}/files?name=${encodeURIComponent('run/out/chart.png')}`)).data).toMatchObject({ binary: true, text: '' });
                // Saving goes into the person's own Arena folder: text as text, anything else as the file it is.
                const username = testStartup.admin.username;
                const kept = await post(`/arena/runs/${run.id}/files/save`, { name: 'run/out/report.csv' });
                expect(kept.status).toBe(201);
                expect(saves.at(-1).body).toMatchObject({ filePath: `/${username}/Arena/Refund policy/report.csv`, content: 'a,b\n1,2\n', onConflict: 'rename' });
                expect((await post(`/arena/runs/${run.id}/files/save`, { name: 'run/out/chart.png' })).data).toMatchObject({ path: `/${username}/Arena/Refund policy/chart.png` });
                expect(saves.at(-1).form).toBe(true);
                expect((await post(`/arena/runs/${run.id}/files/save`, { name: 'final-answer.md' })).status).toBe(201);
                expect((await post(`/arena/runs/${run.id}/files/save`, { name: 'nope.md' })).status).toBe(404);
                await testStartup.loginAsUser('user');
                expect((await post(`/arena/runs/${run.id}/files/save`, { name: 'final-answer.md' })).status).toBe(404);
                await testStartup.loginAsUser('admin');

                // A program that ends with an error fails its step, and what waited on it is skipped.
                exit = 1;
                const failed = await finished((await post(`/arena/projects/${made.id}/runs`, {})).data.run.id);
                expect(failed.steps.map((step) => [step.id, step.state])).toEqual([['code', 'done'], ['run', 'failed'], ['sum', 'skipped']]);
                expect(failed.steps.find((step) => step.id === 'run')).toMatchObject({ message: 'The program ended with exit code 1.' });
                expect(failed.steps.find((step) => step.id === 'run').log.at(-1).text).toContain('AssertionError: 41 != 42');
                expect(failed.status).toBe('partial');
            } finally {
                setSandboxClient(null);
                setFilesFetch(null);
                delete process.env.SANDBOX_API_KEY;
                delete process.env.SANDBOX_WORKSPACE_ID;
                delete process.env.SANDBOX_SNAPSHOT;
            }
        });

        test('a gentle run has one model at a time on a computer; a fast run starts a second beside it only when memory allows', async () => {
            await testStartup.loginAsUser('admin');
            state.answerFor = answering(() => 'Some work.');
            const plan = flow([`  <Node id="a" label="One" role="writer" device="${device}" model="custom-thing:latest" />`, node('b', 'writer', 'Two')].join('\n'));
            const statesAfter = async (body, until) => {
                const made = await project(plan);
                state.loadHold = true;
                const started = (await post(`/arena/projects/${made.id}/runs`, body)).data.run;
                let seen = [];
                for (let tries = 0; tries < 40; tries += 1) {
                    await wait(25);
                    seen = (await get(`/arena/runs/${started.id}`)).data.run.steps.map((step) => step.state);
                    if (until && seen.join() === until) break;
                }
                state.loadHold = false;
                const run = await finished(started.id);
                expect(run.status).toBe('done');
                return { seen, run };
            };
            await withHardware({ memoryMb: 32768, gpuMemoryMb: 25600, gpuName: 'Large card' }, async () => {
                const gentle = await statesAfter({});
                expect(gentle.seen).toEqual(['working', 'waiting']);
                expect(gentle.run.mode).toBe('gentle');
                const fast = await statesAfter({ mode: 'fast' }, 'working,working');
                expect(fast.seen).toEqual(['working', 'working']);
                expect(fast.run.mode).toBe('fast');
            });
            // A card already full of another model has no room for a second one, so the fast run waits like a gentle one.
            await withHardware({ memoryMb: 16384, gpuMemoryMb: 8192, gpuName: 'Small card' }, async () => {
                state.running = [{ name: 'other:8b', size: 7 * 1024 * MB, size_vram: 7 * 1024 * MB }];
                expect((await statesAfter({ mode: 'fast' })).seen).toEqual(['working', 'waiting']);
            });
            expect((await post(`/arena/projects/${(await project(plan)).id}/runs`, { mode: 'quick' })).status).toBe(400);
        });

        test('a failed step is tried once more by itself, on a fallback model when one fits; the failure stays in its history', async () => {
            // The choice: never the same model on the same computer or one that does not fit; another family first, then the larger.
            const step = { model: 'qwen3:8b', device: 'd1', tools: [], sizeMb: 5000 };
            const one = (model, sizeMb, extra = {}) => ({ model, device: 'd1', sizeMb, inPlan: false, fits: true, ...extra });
            expect(arenaFallbackChoice(step, [one('qwen3:8b', 5000), one('qwen3:14b', 9000), one('llama3.1:8b', 4900), one('gemma3:27b', 17000, { fits: false })])).toMatchObject({ model: 'llama3.1:8b' });
            expect(arenaFallbackChoice(step, [one('qwen3:4b', 2500), one('qwen3:14b', 9000)])).toMatchObject({ model: 'qwen3:14b' });
            expect(arenaFallbackChoice(step, [one('llama3.1:8b', 4900), one('granite3.3:8b', 4900, { inPlan: true })])).toMatchObject({ model: 'granite3.3:8b' });
            expect(arenaFallbackChoice(step, [one('qwen3:8b', 5000, { device: 'd2' })])).toMatchObject({ device: 'd2' });
            expect(arenaFallbackChoice(step, [one('qwen3:8b', 5000), one('gemma3:27b', 17000, { fits: false })])).toBeNull();

            await testStartup.loginAsUser('admin');
            let fails = 1;
            const failing = answering((last) => {
                if (last.includes('YOUR STEP: Draft') && fails > 0) {
                    fails -= 1;
                    throw new Error('the model runner stopped');
                }
                return 'The work.';
            });
            state.answerFor = failing;
            const plan = flow([node('draft', 'writer', 'Draft'), node('edit', 'editor', 'Edit'), edge('draft', 'edit')].join('\n'));
            const run = await finished((await post(`/arena/projects/${(await project(plan)).id}/runs`, {})).data.run.id);
            expect(run.status).toBe('done');
            const draft = run.steps.find((one) => one.id === 'draft');
            // This computer also holds custom-thing, of another family: the retry runs on it.
            expect(draft).toMatchObject({ state: 'done', model: 'custom-thing:latest', tries: 1, result: 'The work.', retried: { from: MODEL, to: 'custom-thing:latest' } });
            expect(draft.log.map((entry) => entry.kind)).toEqual(['error', 'retry', 'draft', 'accept']);
            expect(draft.log[0].text).toMatch(/^Failed: /);
            expect(draft.log[1]).toMatchObject({ who: 'the run', text: `Retried on custom-thing:latest, the fallback for ${MODEL}.` });
            expect(state.chatCalls.filter((request) => lastOf(request).includes('YOUR STEP: Draft')).map((request) => request.model)).toEqual([MODEL, 'custom-thing:latest']);

            // It is tried once more only: failing again, the step fails, with both failures in its history, and with no
            // other model on the computer the same one is asked again.
            state.models = state.models.filter((model) => model.name === MODEL);
            fails = 2;
            state.chatCalls.length = 0;
            const again = await finished((await post(`/arena/projects/${(await project(plan)).id}/runs`, {})).data.run.id);
            const failed = again.steps.find((one) => one.id === 'draft');
            expect(failed).toMatchObject({ state: 'failed', model: MODEL, retried: { from: MODEL, to: MODEL } });
            expect(failed.log.map((entry) => entry.kind)).toEqual(['error', 'retry', 'error']);
            expect(failed.log[1].text).toBe(`Retried on ${MODEL}.`);
            expect(again.steps.find((one) => one.id === 'edit').state).toBe('skipped');
            expect(state.chatCalls.filter((request) => lastOf(request).includes('YOUR STEP: Draft'))).toHaveLength(2);
        });

        test('a template is drawn so its look says how it runs: colours and shapes by kind, a dashed line into a reviewer, parallel steps one under the other', async () => {
            await testStartup.loginAsUser('admin');
            const research = (await post('/arena/projects', { from: 'builtin-research' })).data.project.plan;
            expect(research).toContain('<Node id="facts" label="**Gather the facts**&#10;&#10;List what matters about each option for this task. Facts only, no recommendation yet." role="researcher" color="primary" x="0" y="0" />');
            expect(research).toMatch(/<Node id="check"[^>]* role="fact-checker" color="secondary" x="680" y="0" \/>/);
            expect(research).toContain('<Edge source="write" target="check" review="true" dashed="true" />');
            expect(research).toContain('<Edge source="facts" target="write" />');
            const launch = (await post('/arena/projects', { from: 'builtin-launch' })).data.project.plan;
            const at = (id) => launch.match(new RegExp(`<Node id="${id}"[^>]* x="(-?\\d+)" y="(-?\\d+)"`)).slice(1).map(Number);
            expect([at('post'), at('email'), at('lead')]).toEqual([[40, 70], [40, 290], [380, 180]]);
            expect(launch).toMatch(/<Node id="lead"[^>]* color="tertiary"/);
            expect(launch).toContain('<Group id="launch" label="Launch copy" color="tertiary" x="-40" y="-70" width="740" height="520" />');
            expect((await post('/arena/projects', { from: 'builtin-numbers' })).data.project.plan).toMatch(/<Node id="numbers"[^>]* color="primary" shape="cylinder"/);
        });

        test('steps that use the same model on a computer run one after another, before the model is changed', async () => {
            await testStartup.loginAsUser('admin');
            state.answerFor = answering(() => 'Some work.');
            const other = (id, text) => `  <Node id="${id}" label="${text}" role="writer" device="${device}" model="custom-thing:latest" />`;
            const made = await project(flow([other('a', 'One'), node('b', 'writer', 'Two'), other('c', 'Three')].join('\n')));
            const run = await finished((await post(`/arena/projects/${made.id}/runs`, {})).data.run.id);
            expect(run.status).toBe('done');
            expect(state.chatCalls.map((request) => lastOf(request).match(/YOUR STEP: (\w+)/)?.[1]).filter(Boolean)).toEqual(['One', 'Three', 'Two']);
        });

        test('a plan may only use the person\'s own computers, a group\'s limit on models at once holds in a fast run, and Stop waits for the reply in progress', async () => {
            await testStartup.loginAsUser('admin');
            const theirs = await Device.create({ name: 'Theirs', hostname: 'theirs', kind: 'companion', registeredBy: testStartup.user.id, keyHash: 'y' });
            try {
                const foreign = await project(`<Flow>\n  <Node id="a" label="Write" role="writer" device="${theirs.id}" model="${MODEL}" />\n</Flow>`);
                expect((await post(`/arena/projects/${foreign.id}/runs`, {})).data.problems.a).toEqual(['Plans run on your own computers: choose one of them.']);
            } finally {
                await Device.deleteOne({ _id: theirs._id });
            }

            state.answerFor = answering(() => 'Some work.');
            const grouped = await project(`<Flow>\n  <Group id="g" label="Team" most="1" />\n${node('a', 'writer', 'One', 'group="g" ')}\n${node('b', 'writer', 'Two', 'group="g" ')}\n</Flow>`);
            state.loadHold = true;
            const started = (await post(`/arena/projects/${grouped.id}/runs`, { mode: 'fast' })).data.run;
            await wait(600);
            const during = (await get(`/arena/runs/${started.id}`)).data.run;
            // The same model on the same computer would run side by side in a fast run; the group allows one.
            expect(during.steps.map((step) => step.state)).toEqual(['working', 'waiting']);
            // Stop lets the reply in progress finish: the run is stopping until then, and the step keeps what it wrote.
            expect((await post(`/arena/runs/${started.id}/stop`, {})).data.run.status).toBe('stopping');
            await wait(100);
            expect((await get(`/arena/runs/${started.id}`)).data.run.status).toBe('stopping');
            state.loadHold = false;
            const stopped = await finished(started.id);
            expect(stopped.status).toBe('stopped');
            expect(stopped.steps.map((step) => [step.state, step.result])).toEqual([['stopped', 'Some work.'], ['stopped', '']]);
        });

        test('a step whose computer is offline moves to another computer with the same model, or waits for the minutes it gives, as the step says', async () => {
            await testStartup.loginAsUser('admin');
            const owner = testStartup.admin.id;
            const laptop = await Device.create({ name: 'Laptop', hostname: 'laptop', kind: 'companion', registeredBy: owner, keyHash: 'x' });
            const before = setArenaRules({ minuteMs: 40, tickMs: 20 });
            state.answerFor = answering(() => 'The work.');
            const runWith = async (extra) => {
                const plan = `<Flow>\n  <Node id="a" label="Write" role="writer" device="${laptop.id}" model="${MODEL}" ${extra}/>\n</Flow>`;
                const made = await project(plan);
                const { steps, links } = arenaPlan(plan);
                const run = await ArenaRun.create({
                    owner, project: made.id, number: 1, plan, task: 'Write it.', links, status: 'running', master: { model: MODEL, device, skills: [] },
                    steps: steps.map((step) => ({ ...step, state: 'waiting', tries: 0, accepted: null, result: '', log: [], message: '' }))
                });
                await resumeArenaRuns();
                return finished(String(run._id));
            };
            try {
                // As before, with nothing said: the step fails plainly.
                const plain = await runWith('');
                expect(plain.steps[0]).toMatchObject({ state: 'failed', message: 'Laptop is offline.' });

                // Move: this computer has the model, so the step runs here.
                const moved = await runWith('offline="move" ');
                expect(moved.status).toBe('done');
                expect(moved.steps[0]).toMatchObject({ state: 'done', device, tries: 1, result: 'The work.' });
                expect(moved.steps[0].log[0]).toMatchObject({ kind: 'note', who: 'the run', text: `Laptop went offline, so this step moved to ${(await Device.findById(device)).name}.` });

                // Move with nowhere to go: no other computer holds the model.
                state.models = state.models.filter((model) => model.name !== MODEL);
                const nowhere = await runWith('offline="move" ');
                expect(nowhere.steps[0]).toMatchObject({ state: 'failed', message: `Laptop is offline. No other computer of yours has ${MODEL} and room for it.` });

                // Another of my models: with that model gone, the step moves to another model this computer holds.
                // (The master's own model is gone too, so the run ends partial: only the step is checked here.)
                const other = await runWith('offline="model" ');
                expect(other.steps[0]).toMatchObject({ state: 'done', device, model: 'custom-thing:latest', result: 'The work.' });
                expect(other.steps[0].log[0].text).toBe(`Laptop went offline, so this step moved to custom-thing:latest on ${(await Device.findById(device)).name}.`);

                // Cloud, which is not on here: the step fails saying why.
                const cloud = await runWith('offline="cloud" ');
                expect(cloud.steps[0]).toMatchObject({ state: 'failed', message: 'Laptop is offline. Cloud is not on for you, or the credit left is too low.' });

                // Wait: held for its minutes, then it fails saying so.
                const waited = await runWith('offline="wait" wait="2" ');
                expect(waited.steps[0]).toMatchObject({ state: 'failed', message: 'Laptop stayed offline for 2 minutes.', held: null });
                expect(waited.steps[0].log.map((entry) => entry.text)).toEqual(['Laptop went offline. This step waits up to 2 minutes for it to come back.', 'Laptop stayed offline for 2 minutes.']);
            } finally {
                setArenaRules(before);
                await Device.deleteOne({ _id: laptop._id });
            }
        });

        test('another person can neither read nor start nor stop a project', async () => {
            await testStartup.loginAsUser('admin');
            const made = await project(`<Flow>\n  <Node id="a" label="Write" role="writer" device="${device}" model="${MODEL}" />\n</Flow>`);
            await testStartup.loginAsUser('user');
            expect((await get(`/arena/projects/${made.id}`)).status).toBe(404);
            expect((await post(`/arena/projects/${made.id}/runs`, {})).status).toBe(404);
            expect((await get('/arena/projects')).data.projects.some((one) => one.id === made.id)).toBe(false);
            await testStartup.loginAsUser('admin');
        });
    });
});

describe('Files loaded from the web', () => {
    const get = (path) => client.get(`/api/v1${path}`);
    const address = (url) => `/files/remote?url=${encodeURIComponent(url)}`;
    const body = (text, headers = {}) => ({ status: 200, headers, stream: Readable.from([Buffer.from(text)]) });
    let requests = [];
    let pages = {};

    beforeAll(() => {
        setRemoteTransport({
            lookup: async (host) => {
                if (host === 'intranet.example') return [{ address: '10.0.0.5', family: 4 }];
                if (host === 'mixed.example') return [{ address: '93.184.216.34', family: 4 }, { address: '127.0.0.1', family: 4 }];
                if (host === 'gone.example') throw new Error('ENOTFOUND');
                return [{ address: '93.184.216.34', family: 4 }];
            },
            request: async (url, pinned) => {
                requests.push({ url: url.href, pinned: pinned.address });
                const page = pages[url.href];
                if (!page) return { status: 404, headers: {}, stream: Readable.from([]) };
                return typeof page === 'function' ? page() : page;
            }
        });
    });

    afterAll(() => setRemoteTransport(null));

    beforeEach(async () => {
        requests = [];
        pages = {};
        await testStartup.loginAsUser('user');
    });

    test.each([
        ['8.8.8.8', true], ['93.184.216.34', true], ['2606:4700:4700::1111', true], ['192.0.66.161', true], ['198.51.99.1', true],
        ['192.0.0.8', false], ['192.0.2.1', false], ['198.51.100.7', false], ['203.0.113.9', false],
        ['127.0.0.1', false], ['10.1.2.3', false], ['172.16.0.1', false], ['172.31.255.255', false], ['192.168.1.10', false],
        ['169.254.169.254', false], ['100.64.0.1', false], ['0.0.0.0', false], ['224.0.0.1', false],
        ['::1', false], ['fd00::1', false], ['fe80::1', false], ['::ffff:127.0.0.1', false], ['not-an-ip', false]
    ])('%s is public: %s', (ip, expected) => {
        expect(isPublicAddress(ip)).toBe(expected);
    });

    test('needs sign-in', async () => {
        client.clearCookies();
        client.authenticatedAs = null;
        expect((await get(address('https://files.example/a.obj'))).status).toBe(401);
        expect(requests).toHaveLength(0);
    });

    test('passes a public https file through', async () => {
        pages['https://files.example/house.obj'] = body('v 0 0 0\nv 1 0 0\n', { 'content-type': 'text/html' });
        const response = await get(address('https://files.example/house.obj'));
        expect(response.status).toBe(200);
        expect(String(response.data)).toContain('v 1 0 0');
        expect(response.headers['content-type']).toMatch(/octet-stream/);
        expect(response.headers['content-disposition']).toMatch(/attachment/);
        expect(response.headers['x-content-type-options']).toBe('nosniff');
        expect(requests).toEqual([{ url: 'https://files.example/house.obj', pinned: '93.184.216.34' }]);
    });

    test.each([
        'http://files.example/a.obj',
        'https://user:pass@files.example/a.obj',
        'https://127.0.0.1/a.obj',
        'https://[::1]/a.obj',
        'https://169.254.169.254/latest/meta-data',
        'https://intranet.example/a.obj',
        'https://mixed.example/a.obj'
    ])('refuses %s without contacting it', async (url) => {
        const response = await get(address(url));
        expect([400, 403]).toContain(response.status);
        expect(requests).toHaveLength(0);
    });

    test('says plainly when an address is blocked', async () => {
        const response = await get(address('https://intranet.example/a.obj'));
        expect(response.data).toMatchObject({ success: false, code: 'REMOTE_BLOCKED' });
        expect(response.data.action).toMatch(/public https/);
    });

    test('follows a redirect to a public address but not to a private one', async () => {
        pages['https://files.example/old.pdf'] = { status: 302, headers: { location: 'https://files.example/new.pdf' }, stream: Readable.from([]) };
        pages['https://files.example/new.pdf'] = body('%PDF-1.4');
        expect(String((await get(address('https://files.example/old.pdf'))).data)).toContain('%PDF-1.4');

        pages['https://files.example/trap.pdf'] = { status: 302, headers: { location: 'https://intranet.example/secret.pdf' }, stream: Readable.from([]) };
        const trapped = await get(address('https://files.example/trap.pdf'));
        expect(trapped.data).toMatchObject({ code: 'REMOTE_BLOCKED' });
        expect(requests.some((entry) => entry.url.includes('intranet'))).toBe(false);
    });

    test('stops after too many redirects', async () => {
        pages['https://files.example/loop'] = () => ({ status: 302, headers: { location: 'https://files.example/loop' }, stream: Readable.from([]) });
        const response = await get(address('https://files.example/loop'));
        expect(response.status).toBe(502);
        expect(response.data).toMatchObject({ code: 'REMOTE_FAILED' });
    });

    test('a site that is limiting requests is tried once more, then reported as busy', async () => {
        let calls = 0;
        pages['https://files.example/slow.png'] = () => (++calls === 1 ? { status: 429, headers: {}, stream: Readable.from([]) } : body('picture'));
        const first = await get(address('https://files.example/slow.png'));
        expect(first.status).toBe(200);
        expect(calls).toBe(2);

        pages['https://files.example/busy.png'] = () => ({ status: 429, headers: {}, stream: Readable.from([]) });
        const second = await get(address('https://files.example/busy.png'));
        expect(second.status).toBe(503);
        expect(second.data).toMatchObject({ code: 'REMOTE_BUSY' });
    });

    test('a missing file, an unknown host and an oversized file each get a plain message', async () => {
        const missing = await get(address('https://files.example/missing.glb'));
        expect(missing.status).toBe(404);
        expect(missing.data).toMatchObject({ code: 'REMOTE_NOT_FOUND', message: 'Nothing exists at this address.' });
        expect((await get(address('https://gone.example/a.glb'))).data).toMatchObject({ code: 'REMOTE_FAILED' });
        pages['https://files.example/huge.mp4'] = body('x', { 'content-length': String(MAX_REMOTE_BYTES + 1) });
        const huge = await get(address('https://files.example/huge.mp4'));
        expect(huge.status).toBe(413);
        expect(huge.data).toMatchObject({ code: 'REMOTE_TOO_LARGE' });
    });

    test('needs a url', async () => {
        expect((await get('/files/remote')).status).toBe(400);
        expect((await get(address('not a url'))).status).toBe(400);
    });
});

describe('Linked devices', () => {
    const TAGS = { models: [{ name: 'tiny:1b', model: 'tiny:1b', size: 1000, digest: 'abc', details: { parameter_size: '1B', quantization_level: 'Q4' }, modified_at: new Date().toISOString() }] };
    const through = (deviceId) => ({ headers: { 'X-Mollama-Device': deviceId }, validateStatus: () => true });
    const hardware = { hostname: 'laptop', platform: 'darwin', cpu: 'Test CPU', cpuThreads: 8, memoryMb: 16384, gpus: [], gpuMemoryMb: 0, diskFreeMb: 50000, diskTotalMb: 100000 };
    const open = [];

    // Stands in for the desktop app: connects, says hello, and answers what the server asks of it.
    const fakeApp = (deviceId, key, { holdPull = false, network = null, build = 'b12591', many = false } = {}) => new Promise((resolve) => {
        const ws = new WebSocket(`ws://localhost:${testStartup.port}/devices`);
        const held = [];
        const app = { ws, welcomed: false, requests: [], orders: [], probes: [], runs: [], pooled: [], poolDown: false, reach: { reachable: true }, closed: new Promise((done) => ws.addEventListener('close', done)), release: () => held.splice(0).forEach((answer) => answer()) };
        open.push(ws);
        const send = (message) => ws.send(JSON.stringify(message));
        ws.addEventListener('open', () => send({ type: 'hello', deviceId, key }));
        ws.addEventListener('close', () => resolve(app));
        ws.addEventListener('message', (event) => {
            const message = JSON.parse(event.data);
            if (message.type === 'welcome') {
                app.welcomed = true;
                return resolve(app);
            }
            // Pooling as the desktop app does it: an order to lend with an address to admit opens the gate on 'bind'.
            if (message.type === 'pool' && message.action === 'apply') {
                if (many) {
                    // Desktop app 1.0.24 on: a gate on every address it is told of, the cable ports' own included.
                    app.orders.push({ role: message.role, binds: message.binds ?? [], allow: message.allow ?? [] });
                    const lending = message.role === 'lend' && (message.binds || []).length > 0 && (message.allow || []).length > 0;
                    return send({ type: 'pool-state', data: { build, role: message.role, setup: 'ready', progress: null, lending, address: lending ? message.binds.find((one) => !one.includes(':')) || message.binds[0] : null, addresses: lending ? message.binds : [], allow: lending ? message.allow : [], port: 50052, detail: null } });
                }
                app.orders.push({ role: message.role, bind: message.bind ?? null, allow: message.allow ?? [] });
                const lending = message.role === 'lend' && Boolean(message.bind) && (message.allow || []).length > 0;
                return send({ type: 'pool-state', data: { build, role: message.role, setup: 'ready', progress: null, lending, address: lending ? message.bind : null, allow: lending ? message.allow : [], port: 50052, detail: null } });
            }
            if (message.type === 'pool' && message.action === 'run') {
                app.runs.push({ model: message.model, helpers: message.helpers, split: message.split, ctx: message.ctx });
                if (app.runError) return send({ id: message.id, type: 'answer', data: { error: app.runError } });
                if (app.holdRun) return held.push(() => send({ id: message.id, type: 'answer', data: { ready: true } }));
                send({ type: 'pool-state', data: { build, role: 'main', setup: 'ready', lending: false, address: null, allow: [], port: 50052, running: message.model, detail: null } });
                return send({ id: message.id, type: 'answer', data: { ready: true } });
            }
            if (message.type === 'request' && message.via === 'pool') {
                app.pooled.push({ path: message.path, body: JSON.parse(message.body || '{}') });
                if (app.poolDown) return send({ id: message.id, type: 'error', code: 'POOL_DOWN', detail: 'The pooled model stopped: the secondary computer at 10.9.4.20 could not be reached for 45 seconds.' });
                send({ id: message.id, type: 'head', status: 200, headers: { 'content-type': 'text/event-stream' } });
                for (const piece of ['Pooled ', 'hello']) send({ id: message.id, type: 'chunk', data: Buffer.from(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content: piece } }] })}\n\n`).toString('base64') });
                send({ id: message.id, type: 'chunk', data: Buffer.from(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: 'stop' }], usage: { prompt_tokens: app.countsMessages ? Math.ceil(app.pooled.at(-1).body.messages.reduce((sum, one) => sum + String(one.content || '').length, 0) / 4) : 5, completion_tokens: 2 } })}\n\ndata: [DONE]\n\n`).toString('base64') });
                return send({ id: message.id, type: 'end' });
            }
            if (message.type === 'pool' && message.action === 'probe') {
                app.probes.push(`${message.address}:${message.port}`);
                return send({ id: message.id, type: 'answer', data: app.reach });
            }
            if (message.type === 'ask' && message.what === 'memory' && app.freeMb) return send({ id: message.id, type: 'answer', data: { freeMb: app.freeMb, gpuFreeMb: app.gpuFreeMb ?? null } });
            if (message.type === 'pool' && message.action === 'stop') {
                app.stops = (app.stops || 0) + 1;
                return send({ type: 'pool-state', data: { build, role: 'main', setup: 'ready', lending: false, address: null, allow: [], port: 50052, running: null, detail: null } });
            }
            if (message.type === 'request' && message.path === '/api/generate') {
                app.unloads = [...(app.unloads || []), JSON.parse(message.body || '{}')];
                app.running = [];
            }
            if (message.type === 'ask') {
                return send({ id: message.id, type: 'answer', data: message.what === 'disk' ? { diskFreeMb: 4242, diskTotalMb: 9000 } : { ...hardware, memoryMb: 32768, ...((app.network || network) ? { network: app.network || network } : {}) } });
            }
            if (message.type !== 'request') return undefined;
            app.requests.push(`${message.method} ${message.path}`);
            const body = message.path === '/api/version' ? { version: '9.9.9' } : message.path === '/api/tags' ? (app.tags || TAGS) : message.path === '/api/ps' ? { models: app.running || [] }
                : message.path === '/api/show' ? { capabilities: ['completion', 'tools'], model_info: (typeof app.info === 'function' ? app.info(JSON.parse(message.body || '{}').model) : app.info) || { 'llama.context_length': 8192 }, details: {} } : null;
            if (message.path === '/api/chat' && app.chat) {
                const asked = JSON.parse(message.body || '{}');
                // null leaves the request unanswered, as a model still writing.
                const content = app.chat(asked);
                if (content === null) return undefined;
                send({ id: message.id, type: 'head', status: 200, headers: { 'content-type': 'application/x-ndjson' } });
                send({ id: message.id, type: 'chunk', data: Buffer.from(`${JSON.stringify({ model: asked.model, message: { role: 'assistant', content }, done: true, done_reason: 'stop', prompt_eval_count: 5, eval_count: 5 })}\n`).toString('base64') });
                return send({ id: message.id, type: 'end' });
            }
            if (message.path === '/api/delete' && app.chat) {
                const gone = JSON.parse(message.body || '{}');
                app.removed = [...(app.removed || []), gone.model || gone.name];
                send({ id: message.id, type: 'head', status: 200, headers: { 'content-type': 'application/json' } });
                return send({ id: message.id, type: 'end' });
            }
            if (!body) {
                const notFound = () => {
                    send({ id: message.id, type: 'head', status: 404, headers: { 'content-type': 'application/json' } });
                    send({ id: message.id, type: 'chunk', data: Buffer.from('{"error":"not found"}').toString('base64') });
                    send({ id: message.id, type: 'end' });
                };
                if (holdPull && message.path === '/api/pull') return held.push(notFound);
                return notFound();
            }
            const text = JSON.stringify(body);
            send({ id: message.id, type: 'head', status: 200, headers: { 'content-type': 'application/json' } });
            send({ id: message.id, type: 'chunk', data: Buffer.from(text.slice(0, 5)).toString('base64') });
            send({ id: message.id, type: 'chunk', data: Buffer.from(text.slice(5)).toString('base64') });
            return send({ id: message.id, type: 'end' });
        });
    });

    const link = async (hostname = 'laptop') => {
        const response = await client.post('/api/v1/devices/link', { hostname, hardware });
        expect(response.status).toBe(201);
        return { id: response.data.device.id, key: response.data.key };
    };
    const listed = async () => (await client.get('/api/v1/devices')).data.devices;
    test('which computers can pool is worked out from their private addresses: same home network or a direct cable, never a Public network', () => {
        expect(subnetOf('10.0.0.135', 24)).toBe('10.0.0.0/24');
        expect(subnetOf('172.26.140.9', 20)).toBe('172.26.128.0/20');
        expect(subnetOf('169.254.40.2', 16)).toBe('169.254.0.0/16');
        expect(subnetOf('not an address', 24)).toBeNull();
        expect(['10.1.2.3', '172.16.0.1', '172.32.0.1', '192.168.1.5', '169.254.9.9', '8.8.8.8'].map(privateKind)).toEqual(['home', 'home', null, 'home', 'cable', null]);
        const pc = (id, publicAddress, addresses, more = {}) => ({ id, name: id, online: true, paused: false, publicAddress, hardware: { memoryMb: 32768, gpuMemoryMb: 8192, network: { addresses } }, ...more });
        const { groups, left } = poolGroups([
            pc('pc', '1.1.1.1', [{ address: '10.0.0.135', prefix: 24, wired: false }, { address: '169.254.1.1', prefix: 16, wired: true }]),
            pc('mac', '1.1.1.1', [{ address: '10.0.0.66', prefix: 24, wired: false }, { address: '169.254.1.2', prefix: 16, wired: true }]),
            pc('away', '2.2.2.2', [{ address: '10.0.0.70', prefix: 24 }]),
            pc('cafe', '1.1.1.1', [{ address: '10.0.0.80', prefix: 24, category: 'public' }]),
            pc('asleep', '1.1.1.1', [{ address: '10.0.0.90', prefix: 24 }], { online: false }),
            pc('resting', '1.1.1.1', [{ address: '10.0.0.91', prefix: 24 }], { paused: true }),
            { id: 'old', name: 'old', online: true, publicAddress: '1.1.1.1', hardware: { memoryMb: 8192 } }
        ]);
        // A direct cable comes first, then the home network; both name the same two computers.
        expect(groups.map((group) => [group.via, group.network, group.computers.map((one) => one.id)])).toEqual([['cable', '169.254.0.0/16', ['pc', 'mac']], ['home', '10.0.0.0/24', ['pc', 'mac']]]);
        expect(groups[0]).toMatchObject({ wired: true, combined: { gpuMemoryMb: 16384, memoryMb: 65536 } });
        // Another home with the same private addresses is not the same network.
        expect(Object.fromEntries(left.map((one) => [one.id, one.reason]))).toEqual({ away: 'alone', cafe: 'public', asleep: 'offline', resting: 'paused', old: 'update' });
        expect(left.find((one) => one.id === 'cafe').message).toMatch(/Public/);

        // A chain of two bare cables (a Mac on Thunderbolt to another Mac, and by Ethernet to a PC): every cable is
        // 169.254.0.0/16, so the Mac in the middle has two addresses in one group, and is listed once with both.
        const chain = poolGroups([
            pc('i9', '1.1.1.1', [{ address: '169.254.10.1', prefix: 16, wired: true }]),
            pc('m3', '1.1.1.1', [{ address: '169.254.10.2', prefix: 16, wired: true }, { address: '169.254.20.2', prefix: 16, wired: true }]),
            pc('pc', '1.1.1.1', [{ address: '169.254.20.1', prefix: 16, wired: true }])
        ]).groups;
        expect(chain).toHaveLength(1);
        expect(chain[0].computers.map((one) => [one.id, one.addresses])).toEqual([['i9', ['169.254.10.1']], ['m3', ['169.254.10.2', '169.254.20.2']], ['pc', ['169.254.20.1']]]);
        expect(chain[0].combined).toEqual({ gpuMemoryMb: 3 * 8192, memoryMb: 3 * 32768 });
    });

    test('what is wrong with a computer\'s connections is named, with the fix, from what its desktop app read', () => {
        const mac = { adapters: [
            { name: 'Wi-Fi', kind: 'wifi', link: true, addresses: ['10.0.0.66'], internet: false },
            { name: 'Thunderbolt Bridge', kind: 'thunderbolt', link: true, addresses: [], internet: false },
            { name: 'USB 10/100/1000 LAN', kind: 'ethernet', link: true, addresses: ['169.254.20.2'], internet: true },
            { name: 'Ethernet Adapter (en4)', kind: 'ethernet', link: false, addresses: [], internet: false }
        ] };
        const found = connectionProblems(mac, 'darwin');
        expect(found.map((one) => [one.kind, one.adapter])).toEqual([['noaddress', 'Thunderbolt Bridge'], ['route', 'USB 10/100/1000 LAN']]);
        expect(found[0].message).toMatch(/Configure IPv4 to Using DHCP/);
        expect(found[1].message).toMatch(/Set Service Order, and drag Wi-Fi to the top/);
        // A port with no signal is only a note; a Mac's spare adapter entries say nothing.
        const pc = { adapters: [
            { name: 'Ethernet', kind: 'ethernet', link: false, addresses: [], internet: false },
            { name: 'A9000_NETGEAR', kind: 'wifi', link: true, addresses: ['10.0.0.135'], internet: true, category: 'public' }
        ] };
        expect(connectionProblems(pc, 'win32')).toEqual([expect.objectContaining({ kind: 'nosignal', level: 'note', adapter: 'Ethernet' })]);
        // A desktop app before 1.0.23 reads no adapters, so nothing is said.
        expect(connectionProblems({ addresses: [] }, 'win32')).toEqual([]);
        expect(connectionProblems(undefined, 'darwin')).toEqual([]);
    });

    test('a computer with two bare cables is told that only one works at a time, and how to give one its own addresses', () => {
        const mac = { adapters: [
            { name: 'Wi-Fi', kind: 'wifi', link: true, addresses: ['10.0.0.66'], internet: true },
            { name: 'Thunderbolt Bridge', kind: 'thunderbolt', link: true, addresses: ['169.254.10.2'], internet: false },
            { name: 'USB 10/100/1000 LAN', kind: 'ethernet', link: true, addresses: ['169.254.30.2'], internet: false },
            { name: 'Thunderbolt 1 (en1)', kind: 'thunderbolt', link: true, addresses: [], internet: false }
        ] };
        const [found] = connectionProblems(mac, 'darwin').filter((one) => one.kind === 'twocables');
        expect(found).toMatchObject({ level: 'problem', adapter: 'Thunderbolt Bridge', title: 'Two cables on one computer', text: 'Thunderbolt Bridge and USB 10/100/1000 LAN take their addresses from the same range, so only one of them works at a time.' });
        expect(found.steps).toHaveLength(2);
        expect(found.message).toMatch(/Thunderbolt Bridge and USB 10\/100\/1000 LAN/);
        expect(found.message).toMatch(/Configure IPv4 to Manually, IP address 10\.254\.1\.1/);
        expect(found.message).toMatch(/other end of that cable, do the same with 10\.254\.1\.2/);
        expect(connectionProblems({ adapters: mac.adapters.slice(0, 2) }, 'darwin').some((one) => one.kind === 'twocables')).toBe(false);
        expect(connectionProblems({ adapters: [...mac.adapters.slice(0, 2), { name: 'Ethernet', kind: 'ethernet', link: true, addresses: ['169.254.5.5'] }] }, 'win32')[0].message).toMatch(/Settings, Network & internet, Ethernet, Thunderbolt Bridge/);
        // Addresses given by hand in 10.254 are a cable of their own: each one its own network, drawn as a cable.
        expect([privateKind('10.254.1.2'), privateKind('10.0.0.5'), privateKind('169.254.1.1')]).toEqual(['cable', 'home', 'cable']);
        const at = (id, address) => ({ id, name: id, online: true, publicAddress: '203.0.113.9', hardware: { gpuMemoryMb: 0, memoryMb: 8192, network: { addresses: [{ address, prefix: 24, interface: 'Thunderbolt Bridge', wired: true, category: 'public' }] } } });
        const { groups } = poolGroups([at('i9', '10.254.1.2'), at('m3', '10.254.1.1')]);
        expect(groups).toEqual([expect.objectContaining({ network: '10.254.1.0/24', via: 'cable' })]);
    });

    test('a 1.0.24 computer pools over its cable ports own IPv6 addresses, so two cables on one computer are no problem', async () => {
        // Grouping: every computer with a port address in one house is one cable group; the checks find which are cabled.
        const at = (id, links) => ({ id, name: id, online: true, publicAddress: '203.0.113.9', hardware: { gpuMemoryMb: 0, memoryMb: 8192, network: { addresses: [], links: links.map((address) => ({ address, interface: 'en5' })) } } });
        const { groups, left } = poolGroups([at('i9', ['fe80::9']), at('m3', ['fe80::31', 'FE80::32']), at('pc', ['fe80::7'])]);
        expect(groups).toEqual([expect.objectContaining({ network: 'fe80::/64', via: 'cable' })]);
        expect(groups[0].computers.map((one) => [one.id, one.addresses])).toEqual([['i9', ['fe80::9']], ['m3', ['fe80::31', 'fe80::32']], ['pc', ['fe80::7']]]);
        expect(left).toEqual([]);
        // Two cables and a cable with no IPv4 address are not problems for an app that pools over the port addresses.
        const adapters = [
            { name: 'Thunderbolt Bridge', kind: 'thunderbolt', link: true, addresses: ['169.254.10.2'], local6: true },
            { name: 'USB 10/100/1000 LAN', kind: 'ethernet', link: true, addresses: ['169.254.30.2'], local6: true },
            { name: 'Ethernet 2', kind: 'ethernet', link: true, addresses: [], local6: true }
        ];
        expect(connectionProblems({ adapters, links: [{ address: 'fe80::31' }, { address: 'fe80::32' }] }, 'darwin')).toEqual([]);
        expect(connectionProblems({ adapters }, 'darwin').map((one) => one.kind)).toEqual(['twocables', 'noaddress']);

        // A lender on 1.0.24 is told to open a gate on its port address and to admit the main computer's.
        await testStartup.loginAsUser('admin');
        const pc = await link('ports-pc');
        const mac = await link('ports-mac');
        const ports = (address) => ({ addresses: [], links: [{ address, interface: 'en5' }] });
        const pcApp = await fakeApp(pc.id, pc.key, { network: ports('fe80::7'), many: true });
        const macApp = await fakeApp(mac.id, mac.key, { network: ports('fe80::31'), many: true });
        const sharing = async () => {
            for (let tries = 0; tries < 60; tries += 1) {
                const pools = (await client.get('/api/v1/devices/pools')).data;
                if (pools.networks.some((group) => group.network === 'fe80::/64' && [pc.id, mac.id].every((id) => group.computers.some((one) => one.id === id)))) return pools;
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
            return null;
        };
        expect(await sharing()).toBeTruthy();
        await client.put(`/api/v1/devices/${pc.id}/pool`, { role: 'main' });
        await client.put(`/api/v1/devices/${mac.id}/pool`, { role: 'lend' });
        for (let tries = 0; tries < 60 && JSON.stringify(macApp.orders.at(-1)?.binds) !== '["fe80::31"]'; tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
        expect(macApp.orders.at(-1)).toEqual({ role: 'lend', binds: ['fe80::31'], allow: ['fe80::7'] });
        // The main computer probes the port address, and the lender counts as reached there.
        for (let tries = 0; tries < 60 && !pcApp.probes.includes('fe80::31:50052'); tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
        expect(pcApp.probes).toContain('fe80::31:50052');
        let pools = null;
        for (let tries = 0; tries < 60; tries += 1) {
            pools = (await client.get('/api/v1/devices/pools')).data;
            if (pools.computers.find((one) => one.id === mac.id)?.reachable === true) break;
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        expect(pools.computers.find((one) => one.id === mac.id)).toMatchObject({ role: 'lend', lending: true, reachable: true });
        await client.put(`/api/v1/devices/${mac.id}/pool`, { role: 'off' });
        await client.put(`/api/v1/devices/${pc.id}/pool`, { role: 'off' });
        pcApp.ws.close();
        macApp.ws.close();
    });

    test('the server checks the connections again by itself when a computer reports another network, and tells its pages', async () => {
        await testStartup.loginAsUser('admin');
        const one = await link('recheck-one');
        const app = await fakeApp(one.id, one.key, { network: { addresses: [{ address: '10.9.9.10', prefix: 24, interface: 'Wi-Fi', wired: false }] } });
        const service = getNotificationService();
        const told = [];
        const real = service.sendToUser.bind(service);
        service.sendToUser = (userId, notification) => {
            if (notification.type === 'pools:changed') told.push(String(userId));
            return real(userId, notification);
        };
        setPoolRecheck(40);
        try {
            app.ws.send(JSON.stringify({ type: 'network', data: { addresses: [{ address: '10.9.9.11', prefix: 24, interface: 'Wi-Fi', wired: false }] } }));
            for (let tries = 0; tries < 60 && told.length === 0; tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
            expect(told.length).toBe(1);
        } finally {
            setPoolRecheck(0);
            service.sendToUser = real;
            app.ws.close();
        }
    });

    test('a lending computer may open its gate on any private address: a home network of any range, a cable, or a cable port', () => {
        // 192.168 is most homes' range and 169.254 every bare cable's: both were once dropped, so lenders there were never probed.
        expect(['192.168.1.20', '169.254.114.140', '172.16.0.5', '10.0.0.135', '10.254.1.2', 'fe80::d6d6:6018:4744:a713'].every(gateAddress)).toBe(true);
        expect(['8.8.8.8', '100.64.0.1', '192.169.0.1', 'fe80::1%en9', '169.254.1', 'example.com'].some(gateAddress)).toBe(false);
    });

    test('a secondary computer the primary does not reach directly is reached along the shortest route the checks found', () => {
        const reached = new Map([
            ['pc|m3', { address: '169.254.30.2' }], ['m3|pc', { address: '169.254.30.1' }],
            ['m3|i9', { address: 'fe80::9' }], ['i9|m3', { address: 'fe80::31' }],
            ['i9|mini', { address: '10.254.1.2' }],
            ['mini|far', { address: '10.254.2.2' }], ['far|edge', { address: '10.254.3.2' }], ['edge|end', { address: '10.254.4.2' }]
        ]);
        const computer = (id, role = 'lend') => ({ id, role, online: true, paused: false });
        const routes = poolRoutes(reached, [computer('pc', 'main'), computer('m3'), computer('i9'), computer('mini'), computer('far', 'off'), computer('edge', 'off'), computer('end')], 'pc');
        // m3 is reached directly, so it has no route; i9 through m3; mini through m3 and i9, each on its own port.
        expect(routes.has('m3')).toBe(false);
        expect(routes.get('i9')).toEqual({ path: ['pc', 'm3', 'i9'], port: 50053, addresses: ['169.254.30.2', 'fe80::9'] });
        expect(routes.get('mini')).toEqual({ path: ['pc', 'm3', 'i9', 'mini'], port: 50054, addresses: ['169.254.30.2', 'fe80::9', '10.254.1.2'] });
        // More than three computers in between is too slow to be worth it.
        expect(routes.has('end')).toBe(false);
        expect(poolRoutes(reached, [computer('pc', 'main'), computer('i9')], null).size).toBe(0);
    });

    test('when only one way works the likely cause is named with what to do: a Mac held back by macOS, or Windows\' firewall', () => {
        const yes = (ms) => ({ ok: true, ms, why: null });
        const no = (why) => ({ ok: false, ms: null, why });
        const computer = (id, name, platform, extra = {}) => ({ id, name, platform, online: true, role: 'off', known: true, lending: false, reachable: null, problems: [], cables: [], homes: [], reason: null, publicNetworks: [], ...extra });
        // Zero M3 is the primary computer and a Mac: zero-pc reaches it, but it cannot reach zero-pc.
        const scene = poolScene({
            main: 'm3',
            computers: [computer('m3', 'Zero M3', 'darwin', { role: 'main' }), computer('pc', 'zero-pc', 'win32', { role: 'lend', lending: true, reachable: false, tried: [{ address: 'fe80::7', reachable: false, detail: 'Nothing answered within 4 seconds.' }] })],
            networks: [{ network: 'fe80::/64', via: 'cable', computers: [{ id: 'm3' }, { id: 'pc' }] }],
            checks: { at: new Date(), pairs: [{ a: 'm3', b: 'pc', via: 'cable', verdict: 'blocked', from: 'pc', there: no('silent'), back: yes(1.2) }] }
        });
        const onCable = scene.issues.find((issue) => issue.on.cable);
        expect(onCable.notes[0]).toMatchObject({ level: 'error', title: 'Zero M3 is not allowed to reach your computers', text: expect.stringMatching(/macOS is holding back Mollama's connections/) });
        expect(onCable.notes[0].steps).toEqual([expect.stringMatching(/^On Zero M3, open System Settings, Privacy & Security, Local Network/), expect.stringMatching(/^Quit Mollama fully/), 'If it still cannot reach it, restart Zero M3.']);
        // The secondary computer's own mark says the same, with what the primary computer tried, never only "nothing answered".
        const onPc = scene.issues.find((issue) => issue.on.computer === 'pc');
        expect(onPc.notes[0]).toMatchObject({ title: 'Zero M3 is not allowed to reach your computers' });
        expect(onPc.notes[0].steps.at(-1)).toMatch(/^What Zero M3 tried: fe80::7 \(cable port address\)/);
        // A Windows computer that nothing reaches, though it reaches out: its firewall, with the steps.
        const windows = poolScene({
            main: 'i9',
            computers: [computer('i9', 'zero i9', 'linux', { role: 'main' }), computer('pc', 'zero-pc', 'win32')],
            networks: [],
            checks: { at: new Date(), pairs: [{ a: 'i9', b: 'pc', via: 'wifi', verdict: 'blocked', from: 'pc', there: no('silent'), back: yes(3) }] }
        });
        expect(windows.issues[0].notes[0]).toMatchObject({ title: "zero-pc's firewall is blocking Mollama", steps: [expect.stringMatching(/Allow an app through firewall/), expect.stringMatching(/tick both Private and Public/), expect.any(String)] });
        // A cable with no answer either way and a Mac on it: the Mac's permission is named on both computers, not a bare "no answer".
        const silent = poolScene({
            main: 'm3',
            computers: [computer('m3', 'Zero M3', 'darwin', { role: 'main' }), computer('pc', 'zero-pc', 'win32', { role: 'lend' })],
            networks: [{ network: 'fe80::/64', via: 'cable', computers: [{ id: 'm3' }, { id: 'pc' }] }],
            checks: { at: new Date(), pairs: [] }
        });
        expect(silent.issues.find((issue) => issue.on.computer === 'm3').notes[0]).toMatchObject({ title: 'Zero M3 may be held back by macOS', steps: [expect.stringMatching(/^On Zero M3, open System Settings, Privacy & Security, Local Network/), expect.any(String), expect.stringMatching(/^Unplug the cable at both ends and plug it back in/), 'If nothing changes, restart Zero M3.'] });
        expect(silent.issues.find((issue) => issue.on.computer === 'pc').notes[0]).toMatchObject({ title: 'No answer over its cable, perhaps from Zero M3' });
    });

    test('the pooling drawing is worked out on the server: cables, routers, every warning with its cause, and where memory runs', () => {
        const yes = (ms) => ({ ok: true, ms, why: null });
        const no = (why) => ({ ok: false, ms: null, why });
        const computer = (id, extra = {}) => ({ id, name: id, online: true, role: 'off', known: true, lending: false, reachable: null, problems: [], cables: [], homes: [], reason: null, publicNetworks: [], ...extra });
        const twoCables = { kind: 'twocables', level: 'problem', adapter: 'Thunderbolt Bridge', title: 'Two cables on one computer', text: 'Only one of them works at a time.', steps: ['Give one its own addresses.'], message: 'Only one of them works at a time. Give one its own addresses.' };
        const view = {
            main: 'pc',
            computers: [
                computer('pc', { role: 'main', cables: ['ethernet'], homes: [{ id: 'h1', wired: false, public: true, name: 'A9000_NETGEAR' }] }),
                computer('m3', { role: 'lend', lending: true, reachable: true, cables: ['thunderbolt', 'ethernet'], problems: [twoCables], homes: [{ id: 'h1', wired: false, public: false }] }),
                computer('i9', { cables: ['thunderbolt'], homes: [{ id: 'h1', wired: false, public: false }] }),
                computer('zero', { online: false, reason: 'offline', message: 'Not connected right now.' })
            ],
            networks: [{ network: '169.254.0.0/16', via: 'cable', computers: [{ id: 'pc' }, { id: 'm3' }, { id: 'i9' }] }],
            checks: { at: new Date(), pairs: [
                { a: 'm3', b: 'pc', via: 'cable', verdict: 'works', from: null, there: yes(3.6), back: yes(3.9) },
                { a: 'i9', b: 'm3', via: 'wifi', verdict: 'oneway', from: 'm3', there: no('Nothing answered.'), back: yes(2) }
            ] }
        };
        const scene = poolScene(view);
        // The one cable the checks found, working (success), with network plugs since only one end has Thunderbolt.
        expect(scene.cables).toEqual([{ a: 'm3', b: 'pc', state: 'works', plug: 'ethernet' }]);
        // One router for the home network and every online computer on it: the Public line cannot be used (error), the two
        // that answered each other over it work (success).
        expect(scene.homes).toEqual([{ id: 'home:h1', members: [{ id: 'pc', way: 'wifi', open: false, state: 'error' }, { id: 'm3', way: 'wifi', open: true, state: 'works' }, { id: 'i9', way: 'wifi', open: true, state: 'works' }] }]);
        const on = (where) => scene.issues.find((issue) => JSON.stringify(issue.on) === JSON.stringify(where));
        // The Public Wi-Fi: an error on its own line, a short title and one sentence, and the steps to make it Private.
        expect(on({ line: ['home:h1', 'pc'] })).toMatchObject({ level: 'error', notes: [{ level: 'error', title: 'Public Wi-Fi', text: 'Windows treats this Wi-Fi as public on pc, so Mollama does not pool over it.' }], fix: { kind: 'private', name: 'pc', networks: ['A9000_NETGEAR'] } });
        // The computer with two cables says so, with its steps; the one whose cable it drops is told why, not to check its cable.
        expect(on({ computer: 'm3' })).toMatchObject({ level: 'warning', notes: [{ title: 'Two cables on one computer', text: 'Only one of them works at a time.', steps: ['Give one its own addresses.'] }] });
        expect(on({ computer: 'i9' }).notes).toEqual([expect.objectContaining({ title: 'No answer over its cable', text: expect.stringMatching(/^m3 has two bare cables and uses only one of them/) })]);
        // Offline is said under the name, never as a warning.
        expect(on({ computer: 'zero' })).toBeUndefined();
        // Memory runs from the secondary computer over the cable the primary reached it by.
        expect(scene.flows).toEqual([{ from: 'm3', to: 'pc', cable: ['m3', 'pc'] }]);

        // A secondary computer the primary cannot reach: a warning on it, and no memory drawn running.
        const unreached = poolScene({ ...view, computers: view.computers.map((one) => (one.id === 'm3' ? { ...one, reachable: false, detail: 'Nothing answered within 4 seconds.', tried: [{ address: '169.254.30.2', reachable: false, detail: 'Nothing answered within 4 seconds.' }, { address: 'fe80::31', reachable: false, detail: 'Nothing answered within 4 seconds.' }] } : one)) });
        expect(unreached.flows).toEqual([]);
        // Every address the primary computer tried is listed with what came back, not only the last answer.
        expect(unreached.issues.find((issue) => issue.on.computer === 'm3').notes).toContainEqual({ level: 'error', title: 'Primary cannot reach it', text: 'pc, the primary computer, tried 2 ways to m3 and none answered.', steps: ['169.254.30.2 (cable): Nothing answered within 4 seconds.', 'fe80::31 (cable port address): Nothing answered within 4 seconds.'] });
        // A Mac not allowed onto the local network is named as the cause whichever address said so.
        const notAllowed = poolScene({ ...view, computers: view.computers.map((one) => (one.id === 'm3' ? { ...one, reachable: false, tried: [{ address: '169.254.30.2', reachable: false, detail: 'This Mac is not allowed to reach computers on your network yet.' }, { address: 'fe80::31', reachable: false, detail: 'Nothing answered within 4 seconds.' }] } : one)) });
        expect(notAllowed.issues.find((issue) => issue.on.computer === 'm3').notes).toContainEqual(expect.objectContaining({ text: 'pc is not allowed onto your local network yet, so it cannot reach m3.' }));
        // A secondary computer joined to the primary only through another computer: said plainly, never a firewall guess.
        const apart = poolScene({ ...view, computers: view.computers.map((one) => (one.id === 'i9' ? { ...one, role: 'lend', lending: true, reachable: false, detail: 'Nothing answered. A firewall on it is probably blocking Mollama.' } : { ...one, problems: [] })), checks: { at: new Date(), pairs: [
            { a: 'm3', b: 'pc', via: 'cable', verdict: 'works', from: null, there: yes(3.6), back: yes(3.9) },
            { a: 'i9', b: 'm3', via: 'cable', verdict: 'works', from: null, there: yes(0.7), back: yes(0.8) }
        ] } });
        const alone = apart.issues.find((issue) => issue.on.computer === 'i9');
        expect(alone).toMatchObject({ level: 'error', notes: [{ title: 'Route not working yet', text: 'i9 reaches pc only through m3, which is not passing its memory along yet.' }] });
        expect(alone.notes[0].steps[0]).toMatch(/^Update the Mollama desktop app to 1\.0\.25 or later on i9, m3 and pc/);
        // Once the computer in between passes it along: a warning that it is a little slower, and memory runs the whole way.
        const routed = poolScene({ ...view, computers: view.computers.map((one) => (one.id === 'i9' ? { ...one, role: 'lend', lending: true, reachable: true, through: ['m3'] } : { ...one, problems: [] })), checks: apart.checks || { at: new Date(), pairs: [
            { a: 'm3', b: 'pc', via: 'cable', verdict: 'works', from: null, there: yes(3.6), back: yes(3.9) },
            { a: 'i9', b: 'm3', via: 'cable', verdict: 'works', from: null, there: yes(0.7), back: yes(0.8) }
        ] } });
        expect(routed.issues.find((issue) => issue.on.computer === 'i9')).toMatchObject({ level: 'warning', notes: [{ title: 'Through another computer', text: 'pc reaches i9 through m3, a little slower than a cable of its own.' }] });
        expect(routed.flows).toContainEqual({ from: 'i9', to: 'pc', hops: ['i9', 'm3', 'pc'] });
        // Over Wi-Fi: it works, slower and less steady than a cable.
        const overWifi = poolScene({ ...view, computers: view.computers.map((one) => (one.id === 'm3' ? { ...one, problems: [], over: 'wifi' } : one)) });
        expect(overWifi.issues.find((issue) => issue.on.computer === 'm3').notes).toContainEqual(expect.objectContaining({ level: 'warning', title: 'Pooled over Wi-Fi' }));
        // A computer still asking its person whether to set pooling up says so with a mark.
        const asking = poolScene({ ...view, computers: view.computers.map((one) => (one.id === 'm3' ? { ...one, problems: [], setup: 'asking', reachable: null } : one)) });
        expect(asking.issues.find((issue) => issue.on.computer === 'm3').notes).toContainEqual(expect.objectContaining({ title: 'Waiting on m3' }));
        expect(JSON.stringify(apart.issues)).not.toMatch(/firewall/i);
        expect(apart.flows).toEqual([{ from: 'm3', to: 'pc', cable: ['m3', 'pc'] }]);
        // A cable with nobody at the other end and no computer with two cables to blame: check the cable.
        const lone = poolScene({ ...view, computers: view.computers.map((one) => ({ ...one, problems: [] })), checks: { at: new Date(), pairs: [] } });
        expect(lone.issues.find((issue) => issue.on.computer === 'i9').notes).toEqual([{ level: 'warning', title: 'No answer over its cable', text: 'None of your computers answered over its cable.', steps: [expect.stringMatching(/^Unplug the cable at both ends and plug it back in/), 'Check that the computer at the other end is on, with Mollama open.'] }]);
        // Before any check, nothing is said about cables, and no memory is drawn.
        const unchecked = poolScene({ ...view, checks: null });
        expect(unchecked.cables).toEqual([]);
        expect(unchecked.flows).toEqual([]);
        expect(unchecked.issues.some((issue) => issue.notes.some((note) => /answered over its cable/.test(note.text)))).toBe(false);
        // Over a shared home network, when there is no cable between them.
        const wifiOnly = poolScene({ ...view, computers: view.computers.map((one) => (one.id === 'pc' ? { ...one, homes: [{ id: 'h1', wired: true, public: false }] } : one)), networks: [], checks: { at: new Date(), pairs: [{ a: 'm3', b: 'pc', via: 'wifi', verdict: 'works', from: null, there: yes(5), back: yes(5) }] } });
        expect(wifiOnly.flows).toEqual([{ from: 'm3', to: 'pc', home: 'home:h1' }]);
        expect(poolScene({ computers: [], networks: [], checks: null, main: null })).toEqual({ cables: [], homes: [], issues: [], flows: [] });
    });

    test('the checks between computers come back as one entry per pair and way, judged by what a pool needs', () => {
        const known = new Set(['i9', 'm3', 'pc']);
        const at = new Date();
        const results = [
            // The Mac in the middle has an address on each cable; only the one on the cable to the other Mac answers it.
            { from: 'i9', to: 'm3', via: 'cable', address: '169.254.20.2', ok: false, why: 'EHOSTUNREACH' },
            { from: 'i9', to: 'm3', via: 'cable', address: '169.254.10.2', ok: false, why: 'EHOSTUNREACH' },
            { from: 'm3', to: 'i9', via: 'cable', address: '169.254.10.1', ok: true, ms: 0.7 },
            { from: 'm3', to: 'pc', via: 'cable', address: '169.254.30.1', ok: true, ms: 0.9 },
            { from: 'pc', to: 'm3', via: 'cable', address: '169.254.30.2', ok: true, ms: 1.1 },
            // zero i9 and zero-pc each have a cable to Zero M3, none between them.
            { from: 'i9', to: 'pc', via: 'cable', address: '169.254.30.2', ok: false, why: 'EHOSTUNREACH' },
            { from: 'pc', to: 'i9', via: 'cable', address: '169.254.10.1', ok: false, why: 'EHOSTUNREACH' },
            { from: 'i9', to: 'm3', via: 'wifi', address: '10.0.0.66', ok: null, why: 'update' },
            { from: 'm3', to: 'i9', via: 'wifi', address: '10.0.0.231', ok: null, why: 'update' },
            // A computer since removed from the account is never shown.
            { from: 'gone', to: 'm3', via: 'cable', address: '169.254.30.1', ok: true, ms: 2 }
        ];
        const pairs = (main) => linkSummary({ at, results }, known, main).pairs.map((pair) => [pair.a, pair.b, pair.via, pair.verdict, pair.from]);
        expect(pairs(null)).toEqual([['i9', 'm3', 'cable', 'oneway', 'm3'], ['m3', 'pc', 'cable', 'works', null], ['i9', 'm3', 'wifi', 'unknown', null]]);
        expect(pairs('m3').slice(0, 2)).toEqual([['i9', 'm3', 'cable', 'enough', 'm3'], ['m3', 'pc', 'cable', 'works', null]]);
        expect(pairs('i9')[0]).toEqual(['i9', 'm3', 'cable', 'blocked', 'm3']);
        const summary = linkSummary({ at, results }, known, 'm3');
        expect(summary.at).toBe(at);
        expect(summary.pairs[0].there).toEqual({ ok: false, ms: null, why: expect.stringMatching(/Local Network/) });
        expect(summary.pairs[0].back).toEqual({ ok: true, ms: 0.7, why: null });
        expect(summary.pairs[2].there.why).toMatch(/^Update the Mollama desktop app/);
        // On a home network a pair that never answers is a problem, not a missing cable.
        const home = linkSummary({ at, results: [{ from: 'i9', to: 'm3', via: 'wifi', ok: false, why: 'silent' }, { from: 'm3', to: 'i9', via: 'wifi', ok: false, why: 'silent' }] }, known, null);
        expect(home.pairs).toEqual([expect.objectContaining({ verdict: 'blocked', there: expect.objectContaining({ why: expect.stringMatching(/firewall/) }) })]);
        expect(linkSummary(null, known)).toBeNull();
    });

    test('lessons are read from lines of JSON or from plain text, and what is wrong with them is said plainly', () => {
        const pairs = Array.from({ length: 24 }, (_, at) => ({ question: `What is rule ${at}?`, answer: `Rule ${at} says be kind.` }));
        const jsonl = readLessons(pairs.map((one) => JSON.stringify(one)).join('\n'));
        expect(jsonl.lessons).toHaveLength(24);
        expect(jsonl.lessons[0]).toEqual([{ role: 'user', content: 'What is rule 0?' }, { role: 'assistant', content: 'Rule 0 says be kind.' }]);
        // Chat-shaped lessons keep their system line; a lesson that does not end with an answer is counted, not used.
        const chats = [...pairs.map((one) => ({ messages: [{ role: 'system', content: 'Be brief.' }, { role: 'user', content: one.question }, { role: 'assistant', content: one.answer }] })), { messages: [{ role: 'user', content: 'no answer' }] }];
        const shaped = readLessons(JSON.stringify(chats));
        expect([shaped.lessons.length, shaped.unread, shaped.lessons[0][0].role]).toEqual([24, 1, 'system']);
        // Plain text: a question and its answer in each block, marked or not. The same lesson twice is one lesson.
        const plain = readLessons([...pairs, pairs[0]].map((one, at) => (at % 2 ? `Q: ${one.question}\nA: ${one.answer}` : `${one.question}\n${one.answer}`)).join('\n\n'));
        expect(plain.lessons).toEqual(jsonl.lessons);
        expect(readLessons('').problem).toMatch(/^Give the lessons/);
        expect(readLessons('Q: one?\nA: yes').problem).toBe('There is 1 lesson here. Training needs at least 20: fewer teach nothing that lasts.');
        expect(readLessons('x'.repeat(1000001)).problem).toMatch(/^The lessons are too long/);
        // About the same number of updates whatever the size, and rows as long as the longest lesson.
        expect(trainSettings(jsonl.lessons, 'habits')).toMatchObject({ epochs: 15, lr: 0.0002, batch: 8, maxLength: 256, r: 64, alpha: 64, quantization: '4bit' });
        const many = Array.from({ length: 800 }, (_, at) => [{ role: 'user', content: `Question ${at} ${'word '.repeat(150)}` }, { role: 'assistant', content: 'An answer.' }]);
        expect(trainSettings(many, 'facts')).toMatchObject({ epochs: 3, lr: 0.0002, batch: 4, maxLength: 512, r: 256, alpha: 256, quantization: 'none' });
        expect(TRAIN_BASES.every((base) => /^[\w.-]+\/[\w.-]+$/.test(base.source))).toBe(true);
        // What a run takes grows with the model, by the trainer's own estimate of the usual run.
        expect(trainNeeds(494032768, 'habits')).toEqual({ gpuMb: 3709, memoryMb: 3482, downloadMb: 1088 });
        expect(trainNeeds(494032768, 'facts').gpuMb).toBe(3707);
        expect([trainNeeds(7615616512, 'habits').gpuMb, trainNeeds(7615616512, 'facts').gpuMb, trainNeeds(32763876352, 'habits').gpuMb]).toEqual([13961, 23884, 42746]);
    });

    test('every setting of a run is named, explained and checked, and a run is worked out from what a person set, their lessons and the card', () => {
        // Each setting belongs to a group, says what it does in plain words, and has limits or choices.
        expect(TRAIN_GROUPS.map((group) => group.id)).toEqual(['adapter', 'precision', 'pace', 'lessons', 'care', 'result']);
        expect(TRAIN_SETTINGS.every((one) => TRAIN_GROUPS.some((group) => group.id === one.group) && one.label && one.about.length > 40
            && (one.type === 'switch' || (one.type === 'choice' && one.options.length >= 2) || (one.type === 'number' && one.min < one.max)))).toBe(true);
        expect(new Set(TRAIN_SETTINGS.map((one) => one.id)).size).toBe(TRAIN_SETTINGS.length);
        // Nothing of the trainer's own wording reaches the page, and what it marks as not working is not offered.
        expect(JSON.stringify(TRAIN_SETTINGS)).not.toMatch(/lora_|target_modules|gradient_|use_dora|early_stop|forgetting_/);

        // A run with nothing changed has a value for every setting, and they pass their own check.
        const usual = trainSettings({ count: 24, longest: 40 }, 'habits');
        expect(Object.keys(usual).sort()).toEqual(TRAIN_SETTINGS.map((one) => one.id).sort());
        expect(usual).toMatchObject({ r: 64, alpha: 64, quantization: '4bit', epochs: 15, batch: 8, accumulate: 1, maxLength: 256, lr: 0.0002, ordinary: 60, seed: 42, shrink: 'auto' });
        expect(settingsProblem(usual)).toBe(null);
        expect(trainUpdates(24, usual)).toBe(141);
        // What a person sets is kept, and what they left follows from it: strength follows size, passes follow how
        // much is read between changes, and fewer everyday questions mean more passes over what is left.
        expect(trainSettings({ count: 24, longest: 40 }, 'habits', { r: 128 })).toMatchObject({ r: 128, alpha: 128 });
        expect(trainSettings({ count: 24, longest: 40 }, 'habits', { r: 128, alpha: 32 })).toMatchObject({ r: 128, alpha: 32 });
        expect(trainSettings({ count: 24, longest: 40 }, 'habits', { batch: 4, accumulate: 2 })).toMatchObject({ batch: 4, accumulate: 2, epochs: 15 });
        expect(trainSettings({ count: 24, longest: 40 }, 'habits', { ordinary: 0 }).epochs).toBe(16);
        expect(trainSettings({ count: 24, longest: 40 }, 'habits', { epochs: 5, nonsense: 1 })).toMatchObject({ epochs: 5 });
        expect(trainSettings({ count: 24, longest: 40 }, 'habits', { nonsense: 1 })).not.toHaveProperty('nonsense');

        // What is wrong with a setting is said in the page's own words.
        expect(settingsProblem({ r: 2 })).toBe('Adapter size must be a whole number between 4 and 512.');
        expect(settingsProblem({ r: 64.5 })).toBe('Adapter size must be a whole number between 4 and 512.');
        expect(settingsProblem({ lr: 0.01 })).toBe('Size of each step (learning rate) must be between 0.000001 and 0.001.');
        expect(settingsProblem({ quantization: '2bit' })).toBe('How finely the model is held must be one of: 4 bits, 8 bits, Full.');
        expect(settingsProblem({ ordinary: 45 })).toBe('Everyday questions mixed in must be one of: None, 30, 60.');
        expect(settingsProblem({ dora: 'yes' })).toBe('Also learn how strongly each part speaks (DoRA) is either on or off.');
        expect(settingsProblem({ nonsense: 1 })).toBe('There is no setting called nonsense.');
        expect(settingsProblem({ onPrompt: true, maskHistory: true })).toBe('Learning the questions too and learning only the last answer of a conversation cannot both be on.');
        expect(settingsProblem([])).toBe('The settings were not understood.');
        expect([settingsProblem(undefined), settingsProblem({}), settingsProblem({ seed: 7, rslora: true, shrink: 'q4' })]).toEqual([null, null, null]);

        // Graphics memory follows how the model is held, the adapter, and how much is read in one step.
        const needs = (parameters, change = {}, longest = 0) => trainNeeds(parameters, { ...usual, ...change }, longest).gpuMb;
        expect([needs(494032768), needs(494032768, { r: 256 }), needs(494032768, { parts: 'all' }), needs(494032768, { checkpointing: true }), needs(494032768, { batch: 1 })]).toEqual([3709, 4000, 4980, 2628, 1650]);
        expect(needs(7615616512, { quantization: '8bit' })).toBe(17731);
        // Long lessons take far more than short ones: every token read in a step costs memory.
        expect(needs(494032768, { batch: 2, maxLength: 1024 }, 4000)).toBe(10771);

        // Given the model and the card, a run that would not fit reads fewer lessons per step and adds the steps up,
        // then trades speed for memory; a run that fits is left alone, and so is whatever the person set.
        const fitted = (parameters, gpuMb, kind = 'habits', given = {}, longest = 0) => {
            const set = trainSettings({ count: 30, longest }, kind, given, { parameters, gpuMb });
            return [set.batch, set.accumulate, set.checkpointing];
        };
        expect(fitted(494032768, 8188)).toEqual([8, 1, false]);
        expect(fitted(3212749824, 8188)).toEqual([4, 2, false]);
        expect(fitted(7615616512, 8188)).toEqual([1, 8, true]);
        expect(fitted(7615616512, 24564)).toEqual([8, 1, false]);
        expect(fitted(494032768, 8188, 'habits', {}, 4000)).toEqual([1, 2, false]);
        expect(fitted(7615616512, 8188, 'habits', { batch: 8 })).toEqual([8, 1, false]);
        expect(fitted(7615616512, 8188, 'habits', { checkpointing: false })).toEqual([1, 8, false]);
        // The passes do not change with it: the adapter is changed as often either way.
        expect(trainSettings({ count: 30, longest: 0 }, 'habits', {}, { parameters: 3212749824, gpuMb: 8188 }).epochs).toBe(trainSettings({ count: 30, longest: 0 }, 'habits').epochs);

        // What our own runs say about a run set this way.
        const notes = (kind, given, place) => {
            const set = trainSettings({ count: 24, longest: 40 }, kind, given);
            return trainNotes(24, kind, set, trainUpdates(24, set), place).join(' | ');
        };
        expect(notes('habits', {})).toBe('With fewer than 60 lessons, ask each thing in several wordings: one lesson alone does not stick.');
        expect(notes('facts', { r: 32, epochs: 2, ordinary: 0 })).toMatch(/changes the adapter only 6 times.*Facts did not stick with an adapter this small/);
        expect(notes('facts', { ordinary: 0, quantization: '4bit' })).toMatch(/Keep the everyday questions at 60.*learned fewer facts.*try another seed/);
        expect(notes('habits', { lr: 0.00001 })).toContain('A step this small taught almost nothing in our tests.');
        expect(notes('habits', { neftune: 5 })).toContain('With noise on it learned more slowly');
        expect(notes('habits', { rslora: true, loraplus: 16 })).toContain('rsLoRA and LoRA+ together made the error blow up');
        expect(notes('facts', { rslora: true })).toContain('With rsLoRA on, a strength of 256 at size 256 speaks 16 times louder than usual, and 16 times overshot in a short run here. A strength near 64 is safer.');
        expect(notes('habits', { rslora: true })).not.toContain('louder');
        expect(notes('habits', { rslora: true, parts: 'all' })).toContain('Every layer together with rsLoRA made the model forget most of what it knew');
        expect(notes('habits', { parts: 'all' })).not.toContain('forget most');
        expect(notes('habits', { batch: 1, accumulate: 8, checkpointing: true }, { fitted: ['batch', 'accumulate', 'checkpointing'], needs: { gpuMb: 7899 }, gpuMb: 8188 }))
            .toMatch(/^To fit this graphics card it reads 1 lesson per step and adds 8 steps up, which trains the same way as 8 at once, only more slowly\. \| To fit this graphics card it also uses less of its memory, which is slower\. \| This only just fits the graphics card\./);
    });

    // Stands in for Hugging Face's public page of facts about a model.
    const HUB = {
        'qwen/qwen2.5-0.5b-instruct': { id: 'Qwen/Qwen2.5-0.5B-Instruct', gated: false, pipeline_tag: 'text-generation', safetensors: { total: 494032768 }, cardData: { license: 'apache-2.0' } },
        'qwen/qwen2.5-7b-instruct': { id: 'Qwen/Qwen2.5-7B-Instruct', gated: false, pipeline_tag: 'text-generation', safetensors: { total: 7615616512 }, cardData: { license: 'apache-2.0' } },
        'acme/big-one-32b': { id: 'acme/Big-One-32B', gated: false, pipeline_tag: 'text-generation', safetensors: { total: 32763876352 }, cardData: {} },
        'meta-llama/llama-3.2-3b-instruct': { id: 'meta-llama/Llama-3.2-3B-Instruct', gated: 'manual', pipeline_tag: 'text-generation', safetensors: { total: 3212749824 } },
        'someone/qwen-gguf': { id: 'someone/qwen-gguf', gated: false, pipeline_tag: 'text-generation' },
        'qwen/qwen3.5-27b': { id: 'Qwen/Qwen3.5-27B', gated: false, pipeline_tag: 'image-text-to-text', safetensors: { total: 27781427952 } }
    };
    const hubAsked = [];
    const fakeHub = async (address) => {
        hubAsked.push(address);
        const found = HUB[address.replace('https://huggingface.co/api/models/', '').toLowerCase()];
        return { status: found ? 200 : 401, json: async () => found || { error: 'Invalid username or password.' } };
    };

    test('any chat model on Hugging Face can be named for training: its facts are read from its public page, and what cannot be trained says why', async () => {
        setTrainFetch(fakeHub);
        try {
            expect(await trainBase('Qwen/Qwen2.5-7B-Instruct')).toEqual({ source: 'Qwen/Qwen2.5-7B-Instruct', label: 'Qwen2.5 7B', parameters: 7615616512, licence: 'apache-2.0', tried: false });
            // A page address works as well as a name, a model not in the suggestions is named after itself, and the facts are kept a while.
            expect(await trainBase('https://huggingface.co/acme/big-one-32b/')).toMatchObject({ source: 'acme/Big-One-32B', label: 'Big-One-32B', licence: null });
            const asked = hubAsked.length;
            await trainBase('qwen/qwen2.5-7b-instruct');
            expect(hubAsked).toHaveLength(asked);
            expect(hubAsked.every((address) => /^https:\/\/huggingface\.co\/api\/models\/[\w.-]+\/[\w.-]+$/.test(address))).toBe(true);
            expect((await trainBase('meta-llama/Llama-3.2-3B-Instruct')).problem).toMatch(/^meta-llama\/Llama-3\.2-3B-Instruct can be downloaded only after agreeing to its makers' terms/);
            expect((await trainBase('someone/qwen-gguf')).problem).toMatch(/is not a chat model in the form training needs/);
            // A model that also takes pictures or sound is trained as a text model: its text part.
            expect(await trainBase('Qwen/Qwen3.5-27B')).toMatchObject({ source: 'Qwen/Qwen3.5-27B', parameters: 27781427952, part: 'text' });
            // Where a downloaded model came from is worked out from what its own file says, surest clue first.
            expect(trainCandidates({ 'general.license.link': 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct/blob/main/LICENSE', 'general.base_model.0.repo_url': 'https://huggingface.co/Qwen/Qwen2.5-0.5B', 'general.finetune': 'Instruct', 'general.basename': 'Qwen2.5', 'general.size_label': '0.5B', 'general.base_model.0.organization': 'Qwen' })).toEqual(['Qwen/Qwen2.5-0.5B-Instruct', 'Qwen/Qwen2.5-0.5B']);
            expect(trainCandidates({ 'general.basename': 'DeepSeek-R1-Distill-Qwen', 'general.size_label': '32B' })).toEqual(['deepseek-ai/DeepSeek-R1-Distill-Qwen-32B']);
            expect(trainCandidates({ 'general.architecture': 'llama', 'general.parameter_count': 70553804800 })).toEqual([]);
            expect(trainCandidates({ 'general.license.link': 'https://evil.example/a/b', 'general.basename': '../x' })).toEqual([]);
            expect((await trainBase('nobody/nothing')).problem).toBe('There is no model called nobody/nothing on Hugging Face. Copy its name from its page there.');
            // Nothing but a maker and a name is ever sent.
            for (const odd of ['qwen2.5:7b', '../../etc/passwd', 'a/b/c', 'a b/c', 'a/b?x=1', '']) expect((await trainBase(odd)).problem).toMatch(/^Name the model as it is on Hugging Face/);
            setTrainFetch(async () => { throw new Error('offline'); });
            expect((await trainBase('Qwen/Qwen2.5-7B-Instruct')).problem).toMatch(/^Hugging Face could not be reached/);
        } finally {
            setTrainFetch();
        }
    });

    test('a downloaded model\'s original is found from its file, its Ollama name or Mollama\'s own record of training it, and a gated one with the person\'s own key', async () => {
        const MORE = {
            ...HUB,
            'mistralai/mistral-nemo-instruct-2407': { id: 'mistralai/Mistral-Nemo-Instruct-2407', gated: false, config: { architectures: ['MistralForCausalLM'] }, safetensors: { total: 12247782400 }, cardData: { license: 'apache-2.0' } },
            'google/gemma-4-e4b': { id: 'google/gemma-4-E4B', gated: false, pipeline_tag: 'any-to-any', safetensors: { total: 7996156490 } },
            'google/gemma-4-e4b-it': { id: 'google/gemma-4-E4B-it', gated: false, pipeline_tag: 'any-to-any', safetensors: { total: 7996156490 } },
            'openai/gpt-oss-20b': { id: 'openai/gpt-oss-20b', gated: false, pipeline_tag: 'text-generation', safetensors: { total: 20914757184, parameters: { BF16: 1804459584, U8: 19110297600 } } },
            'mistralai/ministral-3-14b-instruct-2512': { id: 'mistralai/Ministral-3-14B-Instruct-2512', gated: false, config: { architectures: ['Mistral3ForConditionalGeneration'] }, safetensors: { total: 13945031680, parameters: { BF16: 1781550080, F8_E4M3: 12163481600 } } },
            'mistralai/ministral-3-14b-instruct-2512-bf16': { id: 'mistralai/Ministral-3-14B-Instruct-2512-BF16', gated: false, config: { architectures: ['Mistral3ForConditionalGeneration'] }, safetensors: { total: 13945031680, parameters: { BF16: 13945031680 } } }
        };
        const SEARCH = { 'openai:gpt-oss-20b': ['openai/gpt-oss-safeguard-20b', 'openai/gpt-oss-20b'], 'mistralai:ministral-3-14b': ['mistralai/Ministral-3-14B-Reasoning-2512', 'mistralai/Ministral-3-14B-Instruct-2512-GGUF', 'mistralai/Ministral-3-14B-Instruct-2512'], 'Qwen:0.5b': ['Qwen/Qwen2.5-0.5B-Instruct-GGUF', 'Qwen/Qwen2.5-0.5B-Instruct'] };
        const asked = [];
        setTrainFetch(async (address, options = {}) => {
            asked.push(address);
            const url = new URL(address);
            if (url.pathname === '/api/models' && url.searchParams.get('author')) {
                const found = SEARCH[`${url.searchParams.get('author')}:${url.searchParams.get('search')}`] || [];
                return { ok: true, status: 200, json: async () => found.map((id) => ({ id })) };
            }
            if (options.method === 'HEAD') return { status: { 'hf_good0000000000000000000000': 302, 'hf_waits000000000000000000000': 403 }[options.headers.Authorization.slice(7)] || 401 };
            const found = MORE[url.pathname.replace('/api/models/', '').toLowerCase()];
            return { ok: Boolean(found), status: found ? 200 : 401, json: async () => found || {} };
        });
        try {
            // A maker that gives no task is read by the model's own class; the release's version is part of its name.
            expect(await trainOrigin({ 'general.parameter_count': 12247782400, 'general.basename': 'Mistral-Nemo', 'general.finetune': 'Instruct', 'general.version': '2407', 'general.size_label': '12B' }, { name: 'mistral-nemo:12b' })).toMatchObject({ source: 'mistralai/Mistral-Nemo-Instruct-2407', parameters: 12247782400 });
            // A file naming only the model it was made from is that model's chat version; a picture model's count leaves its picture part out.
            expect(await trainOrigin({ 'general.parameter_count': 7518069290, 'general.base_model.0.repo_url': 'https://huggingface.co/google/gemma-4-E4B' }, { name: 'gemma4:e4b' })).toMatchObject({ source: 'google/gemma-4-E4B-it', part: 'text' });
            // A file naming nothing is searched for by its Ollama name, never taking a copy in another form or another model.
            expect(await trainOrigin({ 'general.parameter_count': 20914757184, 'general.architecture': 'gpt-oss' }, { name: 'gpt-oss:20b' })).toMatchObject({ source: 'openai/gpt-oss-20b', packed: true });
            // Packed weights are swapped for the full-size copy published beside them.
            expect(await trainOrigin({ 'general.parameter_count': 13945031680, 'general.architecture': 'mistral3' }, { name: 'ministral-3:14b' })).toMatchObject({ source: 'mistralai/Ministral-3-14B-Instruct-2512-BF16', part: 'text' });
            expect(trainSearches('gemma3:12b', {}).map((one) => one.words)).toEqual(['gemma3-12b', 'gemma-3-12b', 'gemma3', 'gemma-3']);
            // A model the person named themselves is searched for by its maker and size, and taken only with the same count.
            expect(await trainOrigin({ 'general.parameter_count': 494032768, 'general.architecture': 'qwen2' }, { name: 'veld-keeper:latest' })).toMatchObject({ source: 'Qwen/Qwen2.5-0.5B-Instruct' });
            expect(await trainOrigin({ 'general.parameter_count': 7000000000, 'general.architecture': 'qwen2' }, { name: 'veld-keeper:latest' })).toMatchObject({ lacks: 'origin' });
            // One Mollama trained names its original on its own record.
            expect(await trainOrigin({}, { name: 'my-helper:latest', made: 'Qwen/Qwen2.5-0.5B-Instruct' })).toMatchObject({ source: 'Qwen/Qwen2.5-0.5B-Instruct', made: true });
            // A gated model: what to do is said, and with a key that was let in it is a model like any other.
            const llama = { 'general.parameter_count': 3212749824, 'general.license.link': 'https://huggingface.co/meta-llama/Llama-3.2-3B-Instruct/blob/main/LICENSE' };
            expect(await trainOrigin(llama, { name: 'llama3.2:3b' })).toMatchObject({ lacks: 'terms', source: 'meta-llama/Llama-3.2-3B-Instruct', problem: expect.stringContaining('give Mollama a Hugging Face key') });
            expect(await trainOrigin(llama, { name: 'llama3.2:3b', token: 'hf_waits000000000000000000000' })).toMatchObject({ lacks: 'terms', problem: expect.stringContaining('has not been let in') });
            expect(await trainOrigin(llama, { name: 'llama3.2:3b', token: 'hf_wrong000000000000000000000' })).toMatchObject({ lacks: 'terms', problem: expect.stringContaining('did not accept your key') });
            expect(await trainOrigin(llama, { name: 'llama3.2:3b', token: 'hf_good0000000000000000000000' })).toEqual(expect.objectContaining({ source: 'meta-llama/Llama-3.2-3B-Instruct', gated: true }));
            expect((await trainOrigin(llama, { name: 'llama3.2:3b', token: 'hf_good0000000000000000000000' })).problem).toBeUndefined();
            // Only Hugging Face's own addresses are asked, and the key only for the gated model's first file.
            expect(asked.every((address) => address.startsWith('https://huggingface.co/'))).toBe(true);
        } finally {
            setTrainFetch();
        }
    });

    test('a person\'s Hugging Face key is checked, kept sealed, never sent back, and sent to the computer only for a gated model\'s run', async () => {
        await testStartup.loginAsUser('admin');
        setTrainFetch(async (address, options = {}) => {
            const token = options.headers?.Authorization?.slice(7);
            if (address === 'https://huggingface.co/api/whoami-v2') return { status: token === 'hf_good0000000000000000000000' ? 200 : 401, json: async () => ({ name: 'someone' }) };
            if (options.method === 'HEAD') return { status: token === 'hf_good0000000000000000000000' ? 302 : 403 };
            return fakeHub(address);
        });
        try {
            expect((await client.get('/api/v1/trainings/hub-key')).data.key).toBeNull();
            expect((await client.put('/api/v1/trainings/hub-key', { key: 'not-a-key' }, { validateStatus: () => true })).status).toBe(400);
            expect((await client.put('/api/v1/trainings/hub-key', { key: 'hf_bad00000000000000000000000' }, { validateStatus: () => true })).data).toMatchObject({ code: 'HUB_KEY' });
            const saved = (await client.put('/api/v1/trainings/hub-key', { key: 'hf_good0000000000000000000000' })).data;
            expect(saved.key).toMatchObject({ account: 'someone' });
            expect(JSON.stringify(saved)).not.toContain('hf_good');
            expect(JSON.stringify((await client.get('/api/v1/trainings/hub-key')).data)).not.toContain('hf_good');
            const held = await HubKey.findOne({}).select('+sealed');
            expect(held.sealed).not.toContain('hf_good');

            const pc = await link('gated-pc');
            const app = await fakeApp(pc.id, pc.key);
            const orders = [];
            app.ws.addEventListener('message', (event) => { const message = JSON.parse(event.data); if (message.type === 'train') orders.push(message); });
            app.ws.send(JSON.stringify({ type: 'train-state', data: { version: 2, kit: 'ready', job: null } }));
            await Device.updateOne({ _id: pc.id }, { $set: { 'hardware.gpus': [{ name: 'NVIDIA GeForce RTX 4060 Ti', memoryMb: 8188 }], 'hardware.gpuMemoryMb': 8188, 'hardware.memoryMb': 32768 } });
            await new Promise((resolve) => setTimeout(resolve, 100));
            const lessons = Array.from({ length: 24 }, (_, at) => `Q: What is rule ${at}?\nA: Rule ${at} says be kind.`).join('\n\n');
            const start = (base, name) => client.post('/api/v1/trainings', { device: pc.id, base, name, kind: 'habits', lessons }, { validateStatus: () => true });
            expect((await start('meta-llama/Llama-3.2-3B-Instruct', 'gated-one')).status).toBe(202);
            const until = async (check) => { for (let tries = 0; tries < 80; tries += 1) { const found = check(); if (found) return found; await new Promise((resolve) => setTimeout(resolve, 25)); } throw new Error('never happened'); };
            const gated = await until(() => orders.find((one) => one.job?.name === 'gated-one'));
            expect(gated.job).toMatchObject({ source: 'meta-llama/Llama-3.2-3B-Instruct', token: 'hf_good0000000000000000000000' });
            await Training.updateMany({ device: pc.id }, { status: 'done' });
            expect((await start('Qwen/Qwen2.5-0.5B-Instruct', 'open-one')).status).toBe(202);
            const open = await until(() => orders.find((one) => one.job?.name === 'open-one'));
            expect(open.job.token).toBeUndefined();

            // Without the key, the gated run is refused with what to do.
            expect((await client.delete('/api/v1/trainings/hub-key')).data.key).toBeNull();
            await Training.updateMany({ device: pc.id }, { status: 'done' });
            expect((await start('meta-llama/Llama-3.2-3B-Instruct', 'gated-two')).data).toMatchObject({ code: 'TRAIN_TERMS', message: expect.stringContaining('Agree to them on its page there') });
        } finally {
            setTrainFetch();
        }
    });

    test('a model is trained on a person\'s own computer: the lessons are checked, the desktop app is sent the run, and what it reports becomes the record', async () => {
        await testStartup.loginAsUser('admin');
        setTrainFetch(fakeHub);
        const pc = await link('train-pc');
        const app = await fakeApp(pc.id, pc.key);
        const orders = [];
        app.ws.addEventListener('message', (event) => {
            const message = JSON.parse(event.data);
            if (message.type === 'train') orders.push(message);
        });
        const until = async (check) => {
            for (let tries = 0; tries < 80; tries += 1) {
                const found = await check();
                if (found) return found;
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
            throw new Error('never happened');
        };
        const list = async () => (await client.get('/api/v1/trainings')).data;
        const mine = async () => (await list()).computers.find((one) => one.id === pc.id);
        const say = (data) => app.ws.send(JSON.stringify({ type: 'train-state', data: { version: 2, ...data } }));
        const lessons = Array.from({ length: 24 }, (_, at) => `Q: What is rule ${at}?\nA: Rule ${at} says be kind.`).join('\n\n');
        const start = (body = {}) => client.post('/api/v1/trainings', { device: pc.id, base: 'Qwen/Qwen2.5-0.5B-Instruct', name: 'kind-helper', kind: 'habits', lessons, ...body }, { validateStatus: () => true });

        // An app that has said nothing about training is too old for it; one with no NVIDIA card cannot train yet.
        expect(await mine()).toMatchObject({ ready: false, reason: 'Update the desktop app on this computer: its version cannot train yet.' });
        expect((await start()).data).toMatchObject({ code: 'TRAIN_NOT_READY' });
        say({ kit: 'none', job: null });
        await until(async () => /NVIDIA/.test((await mine()).reason));
        expect(await mine()).toMatchObject({ ready: false, reason: 'Training needs an NVIDIA graphics card for now, and this computer has none.' });
        await Device.updateOne({ _id: pc.id }, { $set: { 'hardware.gpus': [{ name: 'NVIDIA GeForce GTX 1650', memoryMb: 4096 }], 'hardware.gpuMemoryMb': 4096 } });
        expect(await mine()).toMatchObject({ ready: true, reason: 'The first run sets training up on this computer: about 5 GB, asked for there.' });
        // What does not fit that card is refused before anything is sent, and so are lessons that cannot teach.
        const fitOf = async (source, kind) => (await client.get(`/api/v1/trainings/base?device=${pc.id}&source=${encodeURIComponent(source)}&kind=${kind}`)).data;
        expect((await start({ base: 'Qwen/Qwen2.5-7B-Instruct' })).data).toMatchObject({ code: 'TRAIN_TOO_LARGE', message: 'Qwen2.5 7B (7.6B) needs about 8 GB on the graphics card to learn habits, and this computer\'s has 4 GB. Choose a smaller model.' });
        await Device.updateOne({ _id: pc.id }, { $set: { 'hardware.gpus': [{ name: 'NVIDIA GeForce RTX 4060 Ti', memoryMb: 8188 }], 'hardware.gpuMemoryMb': 8188, 'hardware.memoryMb': 32768 } });
        // The page can ask what a model would take of a computer before anything is started.
        expect(await fitOf('Qwen/Qwen2.5-0.5B-Instruct', 'facts')).toMatchObject({ fits: true, reason: null, base: { label: 'Qwen2.5 0.5B', parameters: 494032768, tried: true }, needs: { gpuMb: 3707, memoryMb: 3482, downloadMb: 1088 } });
        // A model the usual run is too much for is still trained: one lesson at a time, steps added up, memory traded for time.
        expect(await fitOf('Qwen/Qwen2.5-7B-Instruct', 'habits')).toMatchObject({ fits: true, needs: { gpuMb: 7899 } });
        expect(await fitOf('Qwen/Qwen2.5-7B-Instruct', 'facts')).toMatchObject({ fits: false, reason: 'Qwen2.5 7B (7.6B) needs about 20 GB on the graphics card to learn facts, and this computer\'s has 8 GB. It would fit as Habits.' });
        expect(await fitOf('acme/big-one-32b', 'habits')).toMatchObject({ fits: false, reason: 'Big-One-32B (32.8B) needs about 26 GB on the graphics card to learn habits, and this computer\'s has 8 GB. Choose a smaller model.' });
        expect(await fitOf('meta-llama/Llama-3.2-3B-Instruct', 'habits')).toMatchObject({ fits: false, lacks: 'terms', base: { source: 'meta-llama/Llama-3.2-3B-Instruct', gated: true }, reason: expect.stringContaining('agreeing to its makers') });
        // The Train tab's list: every model downloaded on the computer, with whether it can be trained there and why not.
        const INFOS = {
            'qwen2.5:0.5b': { 'general.parameter_count': 494032768, 'general.license.link': 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct/blob/main/LICENSE' },
            'big-one:32b': { 'general.parameter_count': 32763876352, 'general.basename': 'Big-One', 'general.size_label': '32B', 'general.organization': 'acme' },
            'llama3.2:3b': { 'general.parameter_count': 3212749824, 'general.license.link': 'https://huggingface.co/meta-llama/Llama-3.2-3B-Instruct/blob/main/LICENSE' },
            'qwen3.5:27b': { 'general.parameter_count': 26895998464, 'general.license.link': 'https://huggingface.co/Qwen/Qwen3.5-27B/blob/main/LICENSE' },
            'mystery:7b': { 'general.parameter_count': 7000000000, 'general.architecture': 'llama' },
            'nomic-embed-text:latest': { 'general.parameter_count': 136727040 }
        };
        app.tags = { models: Object.keys(INFOS).map((name, at) => ({ ...TAGS.models[0], name, model: name, size: (at + 1) * 400 * 1024 * 1024 })) };
        app.info = (name) => INFOS[name];
        const shownModels = (await client.get(`/api/v1/trainings/models?device=${pc.id}&kind=habits`)).data;
        expect(shownModels.computer).toMatchObject({ name: 'train-pc', ready: true, gpuMb: 8188, memoryMb: 32768 });
        const stateOf = (name) => shownModels.models.find((one) => one.name === name);
        expect(stateOf('qwen2.5:0.5b')).toMatchObject({ state: 'ready', source: 'Qwen/Qwen2.5-0.5B-Instruct', licence: 'apache-2.0', sizeMb: 400, reason: null, needs: { gpuMb: 3709 } });
        // Too large for this card: it says how large a card would do, which is what a rented one will be chosen by.
        expect(stateOf('big-one:32b')).toMatchObject({ state: 'card', source: 'acme/Big-One-32B', cardMb: 26307, reason: expect.stringContaining('needs about 26 GB on the graphics card') });
        expect(stateOf('llama3.2:3b')).toMatchObject({ state: 'terms', reason: expect.stringContaining('agreeing to its makers') });
        expect(stateOf('qwen3.5:27b')).toMatchObject({ state: 'card', part: 'text', source: 'Qwen/Qwen3.5-27B' });
        expect(stateOf('mystery:7b')).toMatchObject({ state: 'origin', reason: expect.stringContaining('could not find where this model') });
        expect(stateOf('nomic-embed-text:latest')).toMatchObject({ state: 'other', reason: expect.stringContaining('does not chat') });
        app.tags = null;
        app.info = null;
        // A model that trains on the card still needs the memory to be made into one file at the end.
        await Device.updateOne({ _id: pc.id }, { $set: { 'hardware.memoryMb': 16384 } });
        expect((await fitOf('Qwen/Qwen2.5-7B-Instruct', 'habits')).reason).toBe('Qwen2.5 7B (7.6B) needs about 24 GB of memory to be made into one file at the end, and this computer has 16 GB. Choose a smaller model.');
        await Device.updateOne({ _id: pc.id }, { $set: { 'hardware.memoryMb': 32768 } });
        expect((await start({ lessons: 'Q: one?\nA: yes' })).data).toMatchObject({ code: 'TRAIN_LESSONS', message: 'There is 1 lesson here. Training needs at least 20: fewer teach nothing that lasts.' });
        expect((await start({ base: 'llama9:900b' })).data).toMatchObject({ code: 'TRAIN_BASE_UNKNOWN', message: expect.stringContaining('Name the model as it is on Hugging Face') });
        expect((await start({ base: 'nobody/nothing' })).data).toMatchObject({ code: 'TRAIN_BASE_UNKNOWN' });
        expect((await start({ name: 'Bad Name!' })).status).toBe(400);
        app.tags = { models: [{ ...TAGS.models[0], name: 'kind-helper:latest', model: 'kind-helper:latest' }] };
        expect((await start()).data).toMatchObject({ code: 'TRAIN_NAME_TAKEN' });
        app.tags = null;
        // (A computer that connects is asked how any run it holds is doing; nothing has been sent to run.)
        expect(orders.filter((one) => one.action === 'run')).toHaveLength(0);

        // The run goes to the desktop app with everything it needs: the lessons, the settings, and what to ask before and after.
        const begun = await start();
        expect(begun.status).toBe(202);
        expect(begun.data.training).toMatchObject({ name: 'kind-helper', base: 'Qwen/Qwen2.5-0.5B-Instruct', kind: 'habits', lessons: 24, status: 'queued', percent: 0 });
        const order = await until(() => orders.find((one) => one.action === 'run'));
        expect(order.job).toMatchObject({ id: begun.data.training.id, name: 'kind-helper', source: 'Qwen/Qwen2.5-0.5B-Instruct', shrink: false, settings: { epochs: 15, batch: 8, maxLength: 256, r: 64, alpha: 64, quantization: '4bit' } });
        expect([order.job.lessons.length, order.job.probes.length, order.job.ordinary.length, order.job.control.length]).toEqual([24, 20, 60, 15]);
        expect(order.job.probes[0]).toEqual({ messages: [{ role: 'user', content: 'What is rule 0?' }], answer: 'Rule 0 says be kind.' });
        // The lessons are sent to the computer and not kept on the server; one computer trains one model at a time.
        expect(JSON.stringify(await Training.findById(begun.data.training.id))).not.toContain('says be kind');
        expect((await start({ name: 'another-one' })).data).toMatchObject({ code: 'TRAIN_BUSY' });

        // What the app reports becomes the record, and only for a run of that computer.
        say({ kit: 'ready', job: { id: begun.data.training.id, status: 'training', stage: 'Training', percent: 40.4, loss: 1.2345, before: { recalled: 2, of: 20, kept: 12, keptOf: 12 } } });
        const midway = await until(async () => (await list()).trainings.find((one) => one.status === 'training'));
        expect(midway).toMatchObject({ stage: 'Training', percent: 40, loss: 1.235, before: { recalled: 2, of: 20, kept: 12, keptOf: 12 }, after: null });
        expect((await client.delete(`/api/v1/trainings/${midway.id}`, { validateStatus: () => true })).data).toMatchObject({ code: 'TRAIN_RUNNING' });
        say({ kit: 'ready', job: { id: begun.data.training.id, status: 'done', stage: null, seconds: 141.6, after: { recalled: 18, of: 20, kept: 12, keptOf: 12 }, detail: 'x'.repeat(900) } });
        const done = await until(async () => (await list()).trainings.find((one) => one.status === 'done'));
        expect(done).toMatchObject({ percent: 100, seconds: 142, after: { recalled: 18, of: 20, kept: 12, keptOf: 12 } });
        expect(done.detail).toHaveLength(400);
        expect(done.finishedAt).toBeTruthy();
        // A report after the end changes nothing.
        say({ kit: 'ready', job: { id: begun.data.training.id, status: 'failed', detail: 'late' } });
        await new Promise((resolve) => setTimeout(resolve, 80));
        expect((await list()).trainings.find((one) => one.id === done.id).status).toBe('done');

        // Stopping tells the app, and a stopped run can be taken off the list.
        const second = (await start({ name: 'second-try' })).data.training;
        const stopped = await client.post(`/api/v1/trainings/${second.id}/stop`, {});
        expect(stopped.data.training).toMatchObject({ status: 'stopped', detail: 'Stopped before it finished. Nothing was added to the computer\'s models.' });
        await until(() => orders.find((one) => one.action === 'stop' && one.id === second.id));
        expect((await client.delete(`/api/v1/trainings/${second.id}`)).status).toBe(200);
        expect((await list()).trainings.map((one) => one.name)).toEqual(['kind-helper']);

        // Another person sees none of it and can touch none of it.
        await testStartup.loginAsUser('user');
        expect((await list()).trainings).toEqual([]);
        expect((await client.post(`/api/v1/trainings/${done.id}/stop`, {}, { validateStatus: () => true })).status).toBe(404);
        expect((await start()).status).toBe(404);
        setTrainFetch();
    });

    test('a person sees and changes how a run is set: the page is told what the run would be, and the desktop app is sent what was chosen', async () => {
        await testStartup.loginAsUser('admin');
        setTrainFetch(fakeHub);
        const pc = await link('settings-pc');
        const app = await fakeApp(pc.id, pc.key);
        const orders = [];
        app.ws.addEventListener('message', (event) => {
            const message = JSON.parse(event.data);
            if (message.type === 'train') orders.push(message);
        });
        const until = async (check) => {
            for (let tries = 0; tries < 80; tries += 1) {
                const found = await check();
                if (found) return found;
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
            throw new Error('never happened');
        };
        const say = (data) => app.ws.send(JSON.stringify({ type: 'train-state', data }));
        const shown = async () => (await client.get('/api/v1/trainings')).data;
        const mine = async () => (await shown()).computers.find((one) => one.id === pc.id);
        const lessons = Array.from({ length: 24 }, (_, at) => `Q: What is rule ${at}?\nA: Rule ${at} says be kind.`).join('\n\n');
        const plan = (body = {}) => client.post('/api/v1/trainings/plan', { device: pc.id, base: 'Qwen/Qwen2.5-0.5B-Instruct', kind: 'habits', count: 24, longest: 40, ...body }, { validateStatus: () => true });
        const start = (body = {}) => client.post('/api/v1/trainings', { device: pc.id, base: 'Qwen/Qwen2.5-0.5B-Instruct', name: 'set-helper', kind: 'habits', lessons, ...body }, { validateStatus: () => true });

        // The page is given every setting with its group, its limits and what it does.
        const page = await shown();
        expect(page.groups.map((group) => group.id)).toEqual(['adapter', 'precision', 'pace', 'lessons', 'care', 'result']);
        expect(page.settings).toHaveLength(TRAIN_SETTINGS.length);
        expect(page.settings.find((one) => one.id === 'r')).toMatchObject({ group: 'adapter', type: 'number', from: 'kind', min: 4, max: 512, whole: true, label: 'Adapter size', about: expect.stringContaining('Habits took at 64') });

        // A desktop app from before the settings could be changed: the run is shown as it will be, not sized to the
        // card, and a changed one is refused instead of being trained with the usual settings unsaid.
        say({ kit: 'ready', job: null });
        await until(async () => /NVIDIA/.test((await mine()).reason || ''));
        await Device.updateOne({ _id: pc.id }, { $set: { 'hardware.gpus': [{ name: 'NVIDIA GeForce RTX 4060 Ti', memoryMb: 8188 }], 'hardware.gpuMemoryMb': 8188, 'hardware.memoryMb': 32768 } });
        const old = (await plan()).data;
        expect(old).toMatchObject({ fits: true, canChange: false, fitted: [], updates: 141, needs: { gpuMb: 2827 }, base: { label: 'Qwen2.5 0.5B' }, settings: { r: 64, alpha: 64, quantization: '4bit', epochs: 15, batch: 8, accumulate: 1, maxLength: 256, lr: 0.0002, ordinary: 60, seed: 42 } });
        expect((await plan({ base: 'Qwen/Qwen2.5-7B-Instruct' })).data).toMatchObject({ fits: false, lacks: 'card', fitted: [], reason: expect.stringContaining('It would fit reading one lesson per step with "Use less graphics memory" switched on.') });
        expect((await start({ settings: { seed: 7 } })).data).toMatchObject({ code: 'TRAIN_NOT_READY', message: 'Update the desktop app on that computer to change the settings: its version trains with the usual ones only.' });

        // One that takes settings: what a person changes is checked, worked into the run and its memory, and explained.
        say({ version: 2, kit: 'ready', job: null });
        await until(async () => (await plan()).data.canChange);
        expect((await plan({ settings: { r: 2 } })).data).toMatchObject({ code: 'TRAIN_SETTINGS', message: 'Adapter size must be a whole number between 4 and 512.' });
        expect((await plan({ settings: { nonsense: true } })).status).toBe(400);
        expect((await plan({ device: '0'.repeat(24) })).status).toBe(404);
        expect((await plan({ base: 'nobody/nothing' })).data).toMatchObject({ fits: false, lacks: 'origin', base: null, needs: null, settings: { r: 64 } });
        const changed = (await plan({ kind: 'facts', settings: { r: 32, quantization: '8bit', epochs: 2, ordinary: 0, parts: 'all' } })).data;
        expect(changed.settings).toMatchObject({ r: 32, alpha: 32, quantization: '8bit', epochs: 2, ordinary: 0, parts: 'all', batch: 8 });
        expect(changed.updates).toBe(6);
        expect(changed.notes.join(' ')).toMatch(/changes the adapter only 6 times.*Facts did not stick with an adapter this small/);
        // With no lessons typed yet there is nothing to count, and the run is still shown.
        expect((await plan({ count: 0, longest: 0 })).data).toMatchObject({ fits: true, updates: null, settings: { epochs: 16, batch: 8 } });
        // A larger model is sized to the card, and the page is told which settings that changed and why.
        const large = (await plan({ base: 'Qwen/Qwen2.5-7B-Instruct' })).data;
        expect(large).toMatchObject({ fits: true, fitted: ['batch', 'accumulate', 'checkpointing'], settings: { batch: 1, accumulate: 8, checkpointing: true }, needs: { gpuMb: 7828 } });
        expect(large.notes.slice(0, 3)).toEqual([
            'To fit this graphics card it reads 1 lesson per step and adds 8 steps up, which trains the same way as 8 at once, only more slowly.',
            'To fit this graphics card it also uses less of its memory, which is slower.',
            'This only just fits the graphics card. Close other programs that use it before starting, such as games and video.'
        ]);
        // What a person set is never changed to make it fit: the run is refused, with what would make it fit.
        expect((await plan({ base: 'Qwen/Qwen2.5-7B-Instruct', settings: { batch: 8 } })).data).toMatchObject({ fits: false, lacks: 'card', reason: expect.stringContaining('It would fit reading one lesson per step with "Use less graphics memory" switched on.') });
        expect((await plan({ base: 'Qwen/Qwen2.5-7B-Instruct', settings: { quantization: 'none' } })).data).toMatchObject({ fits: false, reason: expect.stringContaining('It would fit held at 4 bits.') });
        expect((await plan({ base: 'Qwen/Qwen2.5-7B-Instruct', settings: { r: 256 } })).data).toMatchObject({ fits: false, reason: expect.stringContaining('It would fit with a smaller adapter on the usual two parts.') });
        expect((await start({ base: 'Qwen/Qwen2.5-7B-Instruct', settings: { quantization: 'none' } })).data).toMatchObject({ code: 'TRAIN_TOO_LARGE', message: expect.stringContaining('It would fit held at 4 bits.') });
        expect((await start({ settings: { onPrompt: true, maskHistory: true } })).data).toMatchObject({ code: 'TRAIN_SETTINGS', message: expect.stringContaining('cannot both be on') });
        expect((await start({ settings: 'fast' })).status).toBe(400);
        expect(orders.filter((one) => one.action === 'run')).toHaveLength(0);

        // The run goes to the desktop app as it was set, and the record keeps how.
        const begun = await start({ settings: { seed: 7, rslora: true, ordinary: 30, shrink: 'q4', accumulate: 2 } });
        expect(begun.status).toBe(202);
        expect(begun.data.training.settings).toMatchObject({ seed: 7, rslora: true, ordinary: 30, accumulate: 2, shrink: 'q4', r: 64, epochs: 16 });
        const order = await until(() => orders.find((one) => one.action === 'run'));
        expect(order.job).toMatchObject({ shrink: true, large: false, settings: { seed: 7, rslora: true, accumulate: 2, r: 64, alpha: 64, quantization: '4bit', scheduler: 'cosine', batch: 8, checkpointing: false } });
        expect(Object.keys(order.job.settings).sort()).toEqual(TRAIN_SETTINGS.map((one) => one.id).sort());
        expect([order.job.lessons.length, order.job.ordinary.length, order.job.control.length]).toEqual([24, 30, 15]);
        expect((await shown()).trainings.find((one) => one.id === begun.data.training.id).settings).toMatchObject({ seed: 7, rslora: true, ordinary: 30 });
        say({ version: 2, kit: 'ready', job: { id: begun.data.training.id, status: 'done', seconds: 10 } });
        await until(async () => (await shown()).trainings.find((one) => one.id === begun.data.training.id && one.status === 'done'));
        expect((await client.delete(`/api/v1/trainings/${begun.data.training.id}`)).status).toBe(200);
        setTrainFetch();
    });

    test('the Training Lab: an open helper model writes the lessons, the person changes them, the model is trained, sits its exam before and after, and is kept or thrown away', async () => {
        // A text is cut into passages of whole paragraphs, and a helper's reply is read however it wrote its pairs.
        expect(labPassages('One.\n\nTwo.')).toEqual(['One.\n\nTwo.']);
        const long = Array.from({ length: 40 }, (_, at) => `Paragraph ${at} ${'word '.repeat(120)}`.trim()).join('\n\n');
        expect(labPassages(long)).toHaveLength(LAB_RULES.passages);
        expect(labPassages(long).every((passage) => passage.length <= LAB_RULES.passage)).toBe(true);
        expect(labPassages('x'.repeat(5000)).every((passage) => passage.length <= LAB_RULES.passage)).toBe(true);
        expect(labPairs('Here you go:\n```json\n[{"question":"What is A?","answer":"A is one."},{"q":"B?","a":"Two."},{"question":"no answer"}]\n```')).toEqual([{ question: 'What is A?', answer: 'A is one.' }, { question: 'B?', answer: 'Two.' }]);
        expect(labPairs('<think>[{"question":"x","answer":"y"}]</think>{"question":"What is C?","answer":"Three."}\n{"question":"What is D?","answer":"Four."}')).toHaveLength(2);
        expect(labPairs('1. **Q:** What is E?\n**A:** Five.\n\n2. Question: What is F?\nAnswer: Six,\nreally.')).toEqual([{ question: 'What is E?', answer: 'Five.' }, { question: 'What is F?', answer: 'Six,\nreally.' }]);
        expect(labPairs('I cannot do that.')).toEqual([]);
        expect(labClose('The harbour of Veld opens at seven each morning.', 'Veld harbour opens at seven.')).toBe(true);
        expect(labClose('I do not know.', 'Veld harbour opens at seven.')).toBe(false);
        // A model's shape is read from its own file's facts.
        expect(modelShape('qwen2.5:0.5b', { 'general.architecture': 'qwen2', 'general.parameter_count': 494032768, 'qwen2.block_count': 24, 'qwen2.embedding_length': 896, 'qwen2.feed_forward_length': 4864, 'qwen2.attention.head_count': 14, 'qwen2.attention.head_count_kv': 2, 'qwen2.context_length': 32768 }))
            .toEqual({ model: 'qwen2.5:0.5b', params: 494032768, blocks: 24, width: 896, ffn: 4864, heads: 14, kv: 2, ctx: 32768 });
        expect(modelShape('odd', { 'general.architecture': 'bert' })).toBeNull();
        // The exam's benchmark items are marked as Stage 6B marks them.
        const items = labExamItems({ lessons: [{ question: 'Q?', answer: 'Veld harbour opens at seven.', held: true }, { question: 'Taught?', answer: 'Yes.', held: false }] });
        expect(['held', 'knew', 'gsm8k', 'mmlupro'].map((id) => items.filter((item) => item.test === id).length)).toEqual([1, 15, 8, 8]);
        const sum = items.find((item) => item.test === 'gsm8k'), choice = items.find((item) => item.test === 'mmlupro');
        expect(sum.ask).toContain('end your reply with "The answer is N"');
        expect([sum.right('No idea.'), choice.right('The answer is (Z)'), choice.right('I think none.')]).toEqual([false, false, false]);

        await testStartup.loginAsUser('admin');
        setTrainFetch(fakeHub);
        const pc = await link('lab-pc');
        const app = await fakeApp(pc.id, pc.key);
        const orders = [];
        app.ws.addEventListener('message', (event) => {
            const message = JSON.parse(event.data);
            if (message.type === 'train') orders.push(message);
        });
        const any = { validateStatus: () => true };
        const until = async (check, tries = 400) => {
            for (let at = 0; at < tries; at += 1) {
                const found = await check();
                if (found) return found;
                await new Promise((resolve) => setTimeout(resolve, 25));
            }
            throw new Error('never happened');
        };
        const say = (data) => app.ws.send(JSON.stringify({ type: 'train-state', data: { version: 2, ...data } }));
        say({ kit: 'ready', job: null });
        const INFO = { 'general.architecture': 'qwen2', 'general.parameter_count': 494032768, 'general.license.link': 'https://huggingface.co/Qwen/Qwen2.5-0.5B-Instruct/blob/main/LICENSE', 'qwen2.block_count': 24, 'qwen2.embedding_length': 896, 'qwen2.feed_forward_length': 4864, 'qwen2.attention.head_count': 14, 'qwen2.attention.head_count_kv': 2, 'qwen2.context_length': 32768 };
        const have = (...names) => ({ models: names.map((name) => ({ ...TAGS.models[0], name, model: name })) });
        app.tags = have('qwen2.5:0.5b');
        app.info = () => INFO;
        // The helper's turns and the exam's questions are both real requests to the computer's Ollama.
        const helperAsks = [];
        app.chat = (request) => {
            const last = String(request.messages.at(-1).content);
            if (/Write exactly 5 question-and-answer pairs/.test(last)) {
                helperAsks.push(request);
                const about = last.includes('PASSAGE:') ? 'Veld' : last.match(/about (.+?)(?:,| and states|\.)/)?.[1] || 'things';
                return `Here they are.\n\`\`\`json\n${JSON.stringify(Array.from({ length: 5 }, (_, at) => ({ question: `What is fact ${at} of ${about}?`, answer: `Fact ${at} of ${about} is that the harbour bell rings ${at + 3} times.` })))}\n\`\`\``;
            }
            // The exam: the model as it was knows nothing of the lessons, the trained one answers them, and loses one thing it knew.
            if (/What is fact \d/.test(last)) return request.model === 'veld-guide' ? last.replace('What is fact', 'Fact').replace(' of ', ' of ').replace('?', ' is that the harbour bell rings many times.') : 'I do not know.';
            if (/capital of France/.test(last)) return request.model === 'veld-guide' ? 'I am not sure.' : 'Paris.';
            return 'The answer is 0.5.';
        };
        await until(async () => /NVIDIA/.test((await client.get('/api/v1/trainings')).data.computers.find((one) => one.id === pc.id)?.reason || ''));
        await Device.updateOne({ _id: pc.id }, { $set: { 'hardware.gpus': [{ name: 'NVIDIA GeForce RTX 4060 Ti', memoryMb: 8188 }], 'hardware.gpuMemoryMb': 8188, 'hardware.memoryMb': 32768 } });
        // The models of a computer come with their shape, for the drawing.
        const listed = (await client.get(`/api/v1/trainings/models?device=${pc.id}&kind=facts`)).data;
        expect(listed.models.find((one) => one.name === 'qwen2.5:0.5b')).toMatchObject({ state: 'ready', shape: { blocks: 24, width: 896, heads: 14, kv: 2 } });

        const create = (body = {}) => client.post('/api/v1/lab', { device: pc.id, model: 'qwen2.5:0.5b', name: 'veld-guide', kind: 'facts', helper: { device: pc.id, model: 'qwen2.5:0.5b' }, ...body }, any);
        // The helper has to be on the person's own account.
        expect((await create({ helper: { device: 'a'.repeat(24), model: 'x' } })).data).toMatchObject({ code: 'LAB_HELPER' });
        expect((await create({ name: 'Bad Name!' })).status).toBe(400);
        const made = await create();
        expect(made.status).toBe(201);
        const id = made.data.lab.id;
        expect(made.data.lab).toMatchObject({ name: 'veld-guide', model: 'qwen2.5:0.5b', base: 'Qwen/Qwen2.5-0.5B-Instruct', kind: 'facts', lessons: [], writing: { status: 'idle' }, training: null, exam: { status: 'idle' }, result: 'none' });
        const lab = async () => (await client.get(`/api/v1/lab/${id}`)).data.lab;
        const shown = (await client.get('/api/v1/lab')).data;
        expect(shown.labs.map((one) => one.name)).toEqual(['veld-guide']);
        expect(shown.exercises).toHaveLength(10);
        expect(shown.exercises.every((one) => !one.ask)).toBe(true);
        expect(shown.exercises.filter((one) => !one.soon).map((one) => one.id)).toEqual(['subject', 'formats', 'unsure', 'brief']);
        expect(shown.tests.map((one) => one.id)).toEqual(['lessons', 'held', 'knew', 'gsm8k', 'mmlupro']);

        // Nothing is written from a book that was not given, nor for an exercise that is not built.
        const write = (from) => client.post(`/api/v1/lab/${id}/write`, { from }, any);
        expect((await write('subject')).data).toMatchObject({ code: 'LAB_NO_BOOK' });
        expect((await write('tools')).data).toMatchObject({ code: 'LAB_EXERCISE', message: LAB_EXERCISES.find((one) => one.id === 'tools').soon });
        expect((await client.post(`/api/v1/lab/${id}/train`, {}, any)).data).toMatchObject({ code: 'TRAIN_LESSONS' });
        expect((await client.post(`/api/v1/lab/${id}/exam`, {}, any)).data).toMatchObject({ code: 'LAB_NOT_TRAINED' });
        const book = 'Veld is a harbour town on the north shore. Its bell rings at seven each morning, when the fish market opens and the ferry to Marn leaves from the east quay. '.repeat(2);
        // A book comes as a file: a PDF's text is read as a chat attachment's is, a longer text is cut at the limit, and what cannot be read is refused.
        const give = (name, bytes) => client.post(`/api/v1/lab/book?name=${encodeURIComponent(name)}`, bytes, { ...any, headers: { 'Content-Type': 'application/octet-stream' } });
        const pdf = makePdf('Veld is a harbour town on the north shore');
        expect((await give('veld.pdf', pdf)).data.book).toMatchObject({ name: 'veld.pdf', bytes: pdf.length, text: expect.stringContaining('Veld is a harbour town'), passages: 1 });
        const tooLong = await give('long.md', Buffer.from('word '.repeat(90000)));
        expect(tooLong.data.book).toMatchObject({ chars: LAB_RULES.book, whole: 449999, passages: LAB_RULES.passages });
        expect(tooLong.data.book.text).toHaveLength(LAB_RULES.book);
        expect((await give('broken.pdf', Buffer.from('this is not a pdf at all'))).data).toMatchObject({ code: 'FILE_UNREADABLE' });
        expect((await give('picture.png', Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 1, 2, 3]))).data).toMatchObject({ code: 'FILE_UNREADABLE' });
        expect((await client.post('/api/v1/lab/book', Buffer.from('text'), { ...any, headers: { 'Content-Type': 'application/octet-stream' } })).status).toBe(400);
        expect((await client.put(`/api/v1/lab/${id}`, { book: { name: 'veld.txt', bytes: 312, text: book } }, any)).data.lab.book).toEqual({ name: 'veld.txt', bytes: 312, chars: book.length, passages: 1 });

        // The helper reads the passage and writes: four pairs become lessons and one is kept back for the exam.
        expect((await write('subject')).status).toBe(202);
        const first = await until(async () => { const now = await lab(); return now.writing.status === 'done' ? now : null; });
        expect(helperAsks).toHaveLength(1);
        expect(helperAsks[0].model).toBe('qwen2.5:0.5b');
        expect(String(helperAsks[0].messages.at(-1).content)).toContain(`PASSAGE:\n${book.trim()}`);
        expect(first).toMatchObject({ teach: 4, held: 1, counts: { subject: 5 }, writing: { status: 'done', from: 'subject', done: 1, of: 1 } });
        expect(first.lessons[0]).toMatchObject({ question: 'What is fact 0 of Veld?', from: 'subject', held: true, edited: false });
        // Four lessons teach nothing that lasts; an exercise adds its own, one theme a turn, and a repeated question is not kept twice.
        expect((await client.post(`/api/v1/lab/${id}/train`, {}, any)).data).toMatchObject({ code: 'TRAIN_LESSONS' });
        expect((await write('formats')).status).toBe(202);
        expect((await write('brief')).data).toMatchObject({ code: 'LAB_BUSY' });
        const second = await until(async () => { const now = await lab(); return now.writing.status === 'done' && now.writing.from === 'formats' ? now : null; });
        expect(helperAsks).toHaveLength(7);
        expect(second).toMatchObject({ teach: 28, held: 7, counts: { subject: 5, formats: 30 } });
        // The helper's chats are never listed with the person's own, and none is left behind.
        expect((await client.get('/api/v1/chats')).data.chats.some((chat) => chat.title.startsWith('Training Lab'))).toBe(false);
        expect(await Chat.countDocuments({ arena: id })).toBe(0);

        // The person reads the cards and changes them.
        const card = second.lessons.find((lesson) => !lesson.held);
        const edited = (await client.put(`/api/v1/lab/${id}/lessons/${card.id}`, { question: 'When does the bell of Veld ring?', answer: 'It rings at seven each morning.' }, any)).data.lab;
        expect(edited.lessons.find((lesson) => lesson.id === card.id)).toMatchObject({ question: 'When does the bell of Veld ring?', edited: true });
        const gone = second.lessons.filter((lesson) => !lesson.held)[1];
        expect((await client.delete(`/api/v1/lab/${id}/lessons/${gone.id}`, any)).data.lab.teach).toBe(27);
        expect((await client.put(`/api/v1/lab/${id}/lessons/${'b'.repeat(24)}`, { question: 'x', answer: 'y' }, any)).status).toBe(404);

        // Stopped while the helper writes: nothing more is added, nothing is said to have failed, and the Lab is free again.
        const answer = app.chat;
        const helperTurn = (request) => /Write exactly 5 question-and-answer pairs/.test(String(request.messages.at(-1).content));
        let waiting = 0;
        app.chat = (request) => (helperTurn(request) ? (waiting += 1, null) : answer(request));
        expect((await write('unsure')).status).toBe(202);
        await until(() => waiting > 0);
        expect((await write('brief')).data).toMatchObject({ code: 'LAB_BUSY' });
        expect((await client.post(`/api/v1/lab/${id}/write/stop`, {}, any)).status).toBe(200);
        const stopped = await until(async () => { const now = await lab(); return now.writing.status === 'stopped' ? now : null; });
        expect(stopped).toMatchObject({ teach: 27, writing: { status: 'stopped', from: 'unsure', detail: null } });
        expect(waiting).toBe(1);
        expect(await Chat.countDocuments({ arena: id })).toBe(0);

        // A helper that writes far fewer cards than were asked for is said to have done so; those cards are taken off again.
        let turns = 0;
        const brief = JSON.stringify(Array.from({ length: 5 }, (_, at) => ({ question: `How short can answer ${at} be?`, answer: `Answer ${at} is one line.` })));
        app.chat = (request) => (helperTurn(request) ? ((turns += 1) === 1 ? `\`\`\`json\n${brief}\n\`\`\`` : 'I would rather not.') : answer(request));
        expect((await write('brief')).status).toBe(202);
        const few = await until(async () => { const now = await lab(); return now.writing.status === 'done' && now.writing.from === 'brief' ? now : null; });
        expect(few.writing.detail).toMatch(/^The helper wrote 5 cards of the 30 asked for/);
        for (const lesson of few.lessons.filter((one) => one.from === 'brief')) await client.delete(`/api/v1/lab/${id}/lessons/${lesson.id}`, any);
        expect((await lab()).teach).toBe(27);
        app.chat = answer;

        // Training is the Train tab's own run, on the lessons that were not kept back.
        const begun = await client.post(`/api/v1/lab/${id}/train`, {}, any);
        expect(begun.status).toBe(202);
        expect(begun.data.lab.training).toMatchObject({ name: 'veld-guide', base: 'Qwen/Qwen2.5-0.5B-Instruct', kind: 'facts', lessons: 27, status: 'queued' });
        const order = await until(() => orders.find((one) => one.action === 'run'));
        expect(order.job.lessons).toHaveLength(27);
        expect(order.job.lessons.some((row) => row[0].content === 'When does the bell of Veld ring?')).toBe(true);
        expect(order.job.lessons.some((row) => row[0].content === 'What is fact 0 of Veld?')).toBe(false);
        expect((await write('brief')).data).toMatchObject({ code: 'LAB_BUSY', message: 'The model is being trained. Wait for it, or stop it.' });
        expect((await client.delete(`/api/v1/lab/${id}`, any)).data).toMatchObject({ code: 'TRAIN_RUNNING' });
        say({ kit: 'ready', job: { id: order.job.id, status: 'done', seconds: 90, before: { recalled: 1, of: 20, kept: 15, keptOf: 15 }, after: { recalled: 17, of: 20, kept: 14, keptOf: 15 } } });
        await until(async () => (await lab()).training.status === 'done');
        expect((await client.post(`/api/v1/lab/${id}/exam`, {}, any)).status).toBe(202);
        expect((await until(async () => { const now = await lab(); return now.exam.status !== 'running' ? now : null; })).exam).toMatchObject({ status: 'failed', detail: 'veld-guide is no longer on that computer.' });
        app.tags = have('qwen2.5:0.5b', 'veld-guide:latest');

        // The exam asks the model as it was and as it became, on its own computer, and sets the two side by side.
        expect((await client.post(`/api/v1/lab/${id}/exam`, {}, any)).status).toBe(202);
        const examined = await until(async () => { const now = await lab(); return now.exam.status !== 'running' ? now : null; }, 1200);
        expect(examined.exam).toMatchObject({ status: 'done', percent: 100, detail: null });
        expect(examined.exam.tests.map((one) => [one.id, one.of, one.right.before, one.right.after, one.before, one.after])).toEqual([
            ['lessons', 20, 1, 17, 5, 85], ['held', 7, 0, 7, 0, 100], ['knew', 15, 1, 0, 7, 0], ['gsm8k', 8, 0, 0, 0, 0], ['mmlupro', 8, 0, 0, 0, 0]
        ]);
        expect(examined.exam.tests.filter((one) => one.bench).map((one) => one.id)).toEqual(['gsm8k', 'mmlupro']);

        // Thrown away, the model is removed from that computer; another person sees none of it.
        expect((await client.post(`/api/v1/lab/${id}/result`, { keep: true }, any)).data.lab.result).toBe('kept');
        expect((await client.post(`/api/v1/lab/${id}/result`, { keep: false }, any)).data.lab.result).toBe('thrown');
        expect(app.removed).toEqual(['veld-guide']);
        expect((await client.post(`/api/v1/lab/${id}/exam`, {}, any)).data).toMatchObject({ code: 'LAB_NOT_TRAINED' });
        await testStartup.loginAsUser('user');
        expect((await client.get('/api/v1/lab')).data.labs).toEqual([]);
        expect((await client.get(`/api/v1/lab/${id}`, any)).status).toBe(404);
        expect((await client.post(`/api/v1/lab/${id}/write`, { from: 'brief' }, any)).status).toBe(404);
        await testStartup.loginAsUser('admin');
        expect((await client.delete(`/api/v1/lab/${id}`, any)).status).toBe(200);
        expect(await Lab.countDocuments({ _id: id })).toBe(0);
        setTrainFetch();
    });

    test('a person sees which of their linked computers can pool, read from what each desktop app reports when it connects', async () => {
        await testStartup.loginAsUser('admin');
        const home = (address, extra = {}) => ({ addresses: [{ address, prefix: 24, interface: 'Wi-Fi', wired: false, ...extra }] });
        const pc = await link('pool-pc');
        const mac = await link('pool-mac');
        const cafe = await link('pool-cafe');
        const old = await link('pool-old');
        const asleep = await link('pool-asleep');
        await fakeApp(pc.id, pc.key, { network: home('10.9.0.10') });
        await fakeApp(mac.id, mac.key, { network: home('10.9.0.20') });
        await fakeApp(cafe.id, cafe.key, { network: home('10.9.0.30', { category: 'public' }) });
        await fakeApp(old.id, old.key);
        let pools = null;
        for (let tries = 0; tries < 60; tries += 1) {
            pools = (await client.get('/api/v1/devices/pools')).data;
            if (pools.networks.some((group) => group.network === '10.9.0.0/24' && group.computers.length === 2)) break;
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        const group = pools.networks.find((one) => one.network === '10.9.0.0/24');
        expect(group.computers.map((one) => one.address).sort()).toEqual(['10.9.0.10', '10.9.0.20']);
        expect(group).toMatchObject({ via: 'home', wired: false });
        expect(group.combined.memoryMb).toBe(65536);
        const reason = (id) => pools.computers.find((one) => one.id === id)?.reason;
        expect([reason(cafe.id), reason(old.id), reason(asleep.id)]).toEqual(['public', 'update', 'offline']);
        // The public address each link came from is never sent to the page.
        expect(JSON.stringify(pools)).not.toMatch(/publicAddress|127\.0\.0\.1|::1/);
        // Every computer is drawn as a kind of computer; without the desktop app saying, a computer with no graphics card of its own is a laptop.
        expect(pools.computers.find((one) => one.id === cafe.id)).toMatchObject({ form: 'laptop', cables: [] });

        // Another person sees none of these computers.
        await testStartup.loginAsUser('user');
        const theirs = (await client.get('/api/v1/devices/pools')).data;
        expect(JSON.stringify(theirs)).not.toContain(pc.id);
        await testStartup.loginAsUser('admin');
    });

    test('a lending computer is told to admit only its main computer, and the main computer checks that it can reach it', async () => {
        await testStartup.loginAsUser('admin');
        const home = (address) => ({ addresses: [{ address, prefix: 24, interface: 'Ethernet', wired: true }] });
        const until = async (check) => {
            let last = null;
            for (let tries = 0; tries < 80; tries += 1) {
                last = (await client.get('/api/v1/devices/pools')).data;
                if (check(last)) return last;
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
            return last;
        };
        const ordered = async (app, want) => {
            for (let tries = 0; tries < 60 && JSON.stringify(app.orders.at(-1)) !== JSON.stringify(want); tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
            return app.orders.at(-1);
        };
        const pc = await link('lend-pc');
        const mac = await link('lend-mac');
        const pcApp = await fakeApp(pc.id, pc.key, { network: home('10.9.1.10') });
        const macApp = await fakeApp(mac.id, mac.key, { network: home('10.9.1.20') });
        const groupOf = (pools) => pools.networks.find((group) => group.network === '10.9.1.0/24');
        const partOf = (pools, id) => (groupOf(pools)?.computers.some((one) => one.id === id) ? pools.computers.find((one) => one.id === id) : undefined);
        await until((pools) => groupOf(pools)?.computers.length === 2);
        // Computers that never pooled are told nothing.
        expect([pcApp.orders, macApp.orders]).toEqual([[], []]);

        // Lending with no main computer yet sets the computer up but keeps its gate shut.
        expect((await client.put(`/api/v1/devices/${mac.id}/pool`, { role: 'lend' })).status).toBe(200);
        expect(await ordered(macApp, { role: 'lend', bind: null, allow: [] })).toEqual({ role: 'lend', bind: null, allow: [] });

        // Once there is a main computer on the same network, the lender admits that one address and nothing else.
        const set = await client.put(`/api/v1/devices/${pc.id}/pool`, { role: 'main' });
        expect(set.data.main).toBe(pc.id);
        expect(await ordered(pcApp, { role: 'main', bind: null, allow: [] })).toEqual({ role: 'main', bind: null, allow: [] });
        expect(await ordered(macApp, { role: 'lend', bind: '10.9.1.20', allow: ['10.9.1.10'] })).toEqual({ role: 'lend', bind: '10.9.1.20', allow: ['10.9.1.10'] });
        let pools = await until((found) => partOf(found, mac.id)?.reachable === true);
        expect(pcApp.probes).toContain('10.9.1.20:50052');
        expect(partOf(pools, mac.id)).toMatchObject({ role: 'lend', setup: 'ready', lending: true, reachable: true, detail: null });
        expect(partOf(pools, pc.id)).toMatchObject({ role: 'main', lending: false });

        // A gate that turns the main computer away says so.
        pcApp.reach = { reachable: false, detail: 'It turned this computer away.' };
        await client.put(`/api/v1/devices/${mac.id}/pool`, { role: 'off' });
        await client.put(`/api/v1/devices/${mac.id}/pool`, { role: 'lend' });
        pools = await until((found) => partOf(found, mac.id)?.reachable === false);
        expect(partOf(pools, mac.id).detail).toBe('It turned this computer away.');

        // Another person cannot change these computers, and a part that does not exist is refused.
        await testStartup.loginAsUser('user');
        expect((await client.put(`/api/v1/devices/${mac.id}/pool`, { role: 'off' })).status).toBe(404);
        await testStartup.loginAsUser('admin');
        expect((await client.put(`/api/v1/devices/${mac.id}/pool`, { role: 'boss' })).status).toBe(400);

        // A person has one main computer: choosing another makes the first one lend to it, so the two swap.
        await client.put(`/api/v1/devices/${mac.id}/pool`, { role: 'main' });
        expect(await ordered(pcApp, { role: 'lend', bind: '10.9.1.10', allow: ['10.9.1.20'] })).toEqual({ role: 'lend', bind: '10.9.1.10', allow: ['10.9.1.20'] });
        pools = await until((found) => found.main === mac.id && partOf(found, pc.id)?.role === 'lend');
        expect(partOf(pools, mac.id)).toMatchObject({ role: 'main', lending: false });

        // When the main computer goes offline, the lender shuts its gate.
        await client.put(`/api/v1/devices/${pc.id}/pool`, { role: 'lend' });
        expect(await ordered(pcApp, { role: 'lend', bind: '10.9.1.10', allow: ['10.9.1.20'] })).toEqual({ role: 'lend', bind: '10.9.1.10', allow: ['10.9.1.20'] });
        macApp.ws.close();
        await macApp.closed;
        for (let tries = 0; tries < 60 && pcApp.orders.at(-1).allow.length > 0; tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
        expect(await ordered(pcApp, { role: 'lend', bind: null, allow: [] })).toEqual({ role: 'lend', bind: null, allow: [] });
        await client.put(`/api/v1/devices/${pc.id}/pool`, { role: 'off' });
        await client.put(`/api/v1/devices/${mac.id}/pool`, { role: 'off' });
    });

    test('an app that starts again before its old link is seen to close is told its part in the pool again', async () => {
        await testStartup.loginAsUser('admin');
        const { id, key } = await link('restarted-main');
        const first = await fakeApp(id, key, { network: { addresses: [{ address: '10.9.9.10', prefix: 24, interface: 'Ethernet', wired: true }] } });
        await client.put(`/api/v1/devices/${id}/pool`, { role: 'main' });
        for (let tries = 0; tries < 60 && first.orders.at(-1)?.role !== 'main'; tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
        const again = await fakeApp(id, key, { network: { addresses: [{ address: '10.9.9.10', prefix: 24, interface: 'Ethernet', wired: true }] } });
        again.ws.send(JSON.stringify({ type: 'pool-state', data: { build: 'b12591', role: 'off', setup: 'ready', lending: false, address: null, allow: [], port: 50052, detail: null } }));
        for (let tries = 0; tries < 60 && again.orders.at(-1)?.role !== 'main'; tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
        expect(again.orders.at(-1)).toMatchObject({ role: 'main' });
        await client.put(`/api/v1/devices/${id}/pool`, { role: 'off' });
    });

    test('a model that fits only pooled names the main computer it is downloaded to', async () => {
        await testStartup.loginAsUser('admin');
        const home = (address) => ({ addresses: [{ address, prefix: 24, interface: 'Ethernet', wired: true }] });
        const pc = await link('fetch-pc');
        const mac = await link('fetch-mac');
        await fakeApp(pc.id, pc.key, { network: home('10.9.7.10') });
        await fakeApp(mac.id, mac.key, { network: home('10.9.7.20') });
        for (let tries = 0; tries < 60; tries += 1) {
            if ((await client.get('/api/v1/devices/pools')).data.networks.some((group) => group.network === '10.9.7.0/24' && group.computers.length === 2)) break;
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        const pooledIn = async (id) => (await client.get(`/api/v1/devices/${id}/catalogue?size=48`)).data.models.filter((model) => model.pool);
        // Before a main computer is chosen, either one may take the download.
        const before = await pooledIn(pc.id);
        expect(before.length).toBeGreaterThan(0);
        expect(before[0].pool).toMatchObject({ main: null, here: true });
        await client.put(`/api/v1/devices/${pc.id}/pool`, { role: 'main' });
        expect((await pooledIn(pc.id))[0].pool).toMatchObject({ main: 'fetch-pc', here: true });
        expect((await pooledIn(mac.id))[0].pool).toMatchObject({ main: 'fetch-pc', here: false });
        await client.put(`/api/v1/devices/${pc.id}/pool`, { role: 'off' });
    });

    test('a computer that changes network is grouped again at once, and a pool that is off says why', async () => {
        await testStartup.loginAsUser('admin');
        const home = (address, extra = {}) => ({ addresses: [{ address, prefix: 24, interface: 'A9000_NETGEAR', wired: false, ...extra }] });
        const pc = await link('move-pc');
        const mac = await link('move-mac');
        await fakeApp(pc.id, pc.key, { network: home('10.9.8.10') });
        const macApp = await fakeApp(mac.id, mac.key, { network: home('10.9.8.20') });
        const groupNow = async (want) => {
            let pools = null;
            for (let tries = 0; tries < 80; tries += 1) {
                pools = (await client.get('/api/v1/devices/pools')).data;
                if (Boolean(pools.networks.find((group) => group.network === '10.9.8.0/24')) === want) break;
                await new Promise((resolve) => setTimeout(resolve, 50));
            }
            return pools;
        };
        expect((await groupNow(true)).networks.some((group) => group.network === '10.9.8.0/24')).toBe(true);
        await client.put(`/api/v1/devices/${pc.id}/pool`, { role: 'main' });
        await client.put(`/api/v1/devices/${mac.id}/pool`, { role: 'lend' });

        // The Mac's network becomes Public: the pool goes, and the Mac is listed with the connection to set Private.
        macApp.ws.send(JSON.stringify({ type: 'network', data: home('10.9.8.20', { category: 'public' }) }));
        const apart = await groupNow(false);
        expect(apart.computers.find((one) => one.id === mac.id)).toMatchObject({ reason: 'public', publicNetworks: ['A9000_NETGEAR'] });
        // Its Public Wi-Fi is still drawn, by a code that never holds its address, with the name the steps to make it Private need.
        expect(apart.computers.find((one) => one.id === mac.id).homes).toEqual([{ id: expect.stringMatching(/^[0-9a-f]{12}$/), wired: false, public: true, name: 'A9000_NETGEAR' }]);
        // A model that fits only pooled still says so, with the pool off and why.
        const off = (await client.get(`/api/v1/devices/${pc.id}/catalogue?size=48`)).data.models.filter((model) => model.pool);
        expect(off.length).toBeGreaterThan(0);
        expect(off[0].pool).toMatchObject({ main: 'move-pc', here: true });
        expect(off[0].pool.off).toMatch(/move.mac: Windows marks its network as Public/);

        // Back to Private: grouped again, and the pool is on.
        macApp.ws.send(JSON.stringify({ type: 'network', data: home('10.9.8.20', { category: 'private' }) }));
        await groupNow(true);
        const on = (await client.get(`/api/v1/devices/${pc.id}/catalogue?size=48`)).data.models.filter((model) => model.pool);
        expect(on[0].pool.off).toBeUndefined();
        await client.put(`/api/v1/devices/${pc.id}/pool`, { role: 'off' });
        await client.put(`/api/v1/devices/${mac.id}/pool`, { role: 'off' });
    });

    test('the memory a conversation takes is worked out from the model\'s own facts, or not at all', () => {
        const info = { 'general.architecture': 'llama', 'llama.block_count': 32, 'llama.embedding_length': 4096, 'llama.attention.head_count': 32, 'llama.attention.head_count_kv': 8 };
        // 32 layers, 8 heads, 256 numbers a head, a little over a byte each.
        expect(conversationMb(info, 16384)).toBe(Math.ceil((32 * 8 * 256 * 1.0625 * 16384) / MB));
        expect(conversationMb({ ...info, 'llama.attention.key_length': 64, 'llama.attention.value_length': 64 }, 16384)).toBe(Math.ceil((32 * 8 * 128 * 1.0625 * 16384) / MB));
        expect(conversationMb({ 'general.architecture': 'llama' }, 16384)).toBeNull();
        expect(conversationMb(null, 16384)).toBeNull();
    });

    test('a lending computer on another llama.cpp build than the main computer is told why it cannot pool', async () => {
        await testStartup.loginAsUser('admin');
        const home = (address) => ({ addresses: [{ address, prefix: 24, interface: 'Wi-Fi', wired: false }] });
        const main = await link('build-main');
        const helper = await link('build-helper');
        await fakeApp(main.id, main.key, { network: home('10.9.2.10') });
        await fakeApp(helper.id, helper.key, { network: home('10.9.2.20'), build: 'b99999' });
        await client.put(`/api/v1/devices/${main.id}/pool`, { role: 'main' });
        await client.put(`/api/v1/devices/${helper.id}/pool`, { role: 'lend' });
        let part = null;
        for (let tries = 0; tries < 60 && !part?.detail; tries += 1) {
            const pools = (await client.get('/api/v1/devices/pools')).data;
            part = pools.networks.some((group) => group.network === '10.9.2.0/24') ? pools.computers.find((one) => one.id === helper.id) : null;
            if (!part?.detail) await new Promise((resolve) => setTimeout(resolve, 50));
        }
        expect(part.detail).toMatch(/pools a different way/);
        await client.put(`/api/v1/devices/${helper.id}/pool`, { role: 'off' });
        await client.put(`/api/v1/devices/${main.id}/pool`, { role: 'off' });
    });

    test('a ready pool is offered as a computer, starts the model on the main computer and answers through it', async () => {
        await testStartup.loginAsUser('admin');
        const home = (address) => ({ addresses: [{ address, prefix: 24, interface: 'Ethernet', wired: true }] });
        const main = await link('run-main');
        const lender = await link('run-lender');
        const mainApp = await fakeApp(main.id, main.key, { network: home('10.9.4.10') });
        const lenderApp = await fakeApp(lender.id, lender.key, { network: home('10.9.4.20') });
        const pickable = async () => (await client.get('/api/v1/devices?with=online')).data.devices.find((one) => one.kind === 'pool');
        expect(await pickable()).toBeUndefined();

        await client.put(`/api/v1/devices/${main.id}/pool`, { role: 'main' });
        await client.put(`/api/v1/devices/${lender.id}/pool`, { role: 'lend' });
        let pool = null;
        for (let tries = 0; tries < 80 && !pool; tries += 1) {
            pool = await pickable();
            if (!pool) await new Promise((resolve) => setTimeout(resolve, 50));
        }
        expect(pool).toMatchObject({ name: 'Pool: run-main + run-lender', online: true, ollama: { available: true } });
        expect(pool.hardware.memoryMb).toBe(65536);

        // The pool's models are the main computer's.
        const models = (await client.client.get('/api/v1/models', through(pool.id))).data.models.map((one) => one.name);
        expect(models).toEqual(['tiny:1b']);

        mainApp.running = [{ name: 'other:8b', size: 100, size_vram: 100 }];
        // Opening a chat on the pool starts nothing: only a message does.
        const opened = await client.client.post('/api/v1/models/load', { name: 'tiny:1b' }, through(pool.id));
        expect(opened.data).toMatchObject({ ready: false, loading: false });
        await new Promise((resolve) => setTimeout(resolve, 100));
        expect(mainApp.runs).toEqual([]);

        const made = await client.post('/api/v1/chats', { model: 'tiny:1b', device: pool.id });
        const sent = await client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content: 'Hello pool' }, { responseType: 'text', validateStatus: () => true });
        const events = String(sent.data).trim().split('\n').map((line) => JSON.parse(line));
        expect(events.filter((event) => event.type === 'token').map((event) => event.text).join('')).toContain('Pooled hello');
        // Split by what the model needs (tiny here), on the fastest device first.
        expect(mainApp.runs).toEqual([{ model: 'tiny:1b', helpers: ['10.9.4.20:50052'], split: [0.8], ctx: 16384 }]);
        expect(mainApp.pooled[0]).toMatchObject({ path: '/v1/chat/completions', body: { model: 'tiny:1b', stream: true } });
        expect(JSON.stringify(mainApp.pooled[0].body.messages)).toContain('Hello pool');

        // A pooled model whose count shows its functions were not in its prompt is asked again with them in words, and from
        // then on it is asked so at once.
        mainApp.countsMessages = true;
        mainApp.pooled.length = 0;
        const wordy = await client.post('/api/v1/chats', { model: 'tiny:1b', device: pool.id });
        const askWordy = async (content) => String((await client.client.post(`/api/v1/chats/${wordy.data.chat.id}/messages`, { content }, { responseType: 'text', validateStatus: () => true })).data).trim().split('\n').map((line) => JSON.parse(line));
        const twice = await askWordy('Draw a vise');
        expect(mainApp.pooled).toHaveLength(2);
        expect(mainApp.pooled[0].body.tools.length).toBeGreaterThan(0);
        expect(mainApp.pooled[1].body.tools).toBeUndefined();
        expect(mainApp.pooled[1].body.messages[0].content).toContain('FUNCTIONS\nYou can call the functions listed below.');
        expect(twice.some((event) => event.type === 'note' && /not shown its functions/.test(event.text))).toBe(true);
        expect(twice.at(-1).reply.content.match(/Pooled hello/g)).toHaveLength(1);
        mainApp.pooled.length = 0;
        await askWordy('And again');
        expect(mainApp.pooled).toHaveLength(1);
        expect(mainApp.pooled[0].body.tools).toBeUndefined();
        mainApp.countsMessages = false;

        // The memory list shows the pooled model on the primary computer, with who helps, and what the other one lends to.
        const held = (await client.get('/api/v1/devices/memory')).data;
        const mainHeld = held.computers.find((one) => one.id === main.id);
        expect(mainHeld.models).toEqual([expect.objectContaining({ name: 'tiny:1b', source: 'pool', state: 'idle', helpers: ['run-lender'], context: 16384 })]);
        expect(mainHeld.models[0].idleMs).toBeLessThan(60000);
        expect(held.computers.find((one) => one.id === lender.id).lending).toMatchObject({ model: 'tiny:1b', main: 'run-main' });

        // Nothing is loaded ahead on a computer already running a pooled model.
        expect((await client.client.post('/api/v1/models/load', { name: 'tiny:1b' }, through(main.id))).data.loading).toBe(false);

        // Ollama's own models made way for the pooled one.
        expect(mainApp.unloads).toEqual([expect.objectContaining({ model: 'other:8b', keep_alive: 0 })]);

        // A second message uses the model already running: it is not started again.
        await client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content: 'Again' }, { responseType: 'text', validateStatus: () => true });
        expect(mainApp.runs).toHaveLength(1);

        // A message to one of the main computer's own models ends the idle pooled one first, so both are never held at once.
        const own = (await client.post('/api/v1/chats', { model: 'tiny:1b', device: main.id })).data.chat;
        await client.client.post(`/api/v1/chats/${own.id}/messages`, { content: 'Hello computer' }, { responseType: 'text', validateStatus: () => true });
        expect(mainApp.stops).toBe(1);

        // It can be removed from memory by hand too.
        mainApp.ws.send(JSON.stringify({ type: 'pool-state', data: { build: 'b12591', role: 'main', setup: 'ready', lending: false, address: null, allow: [], port: 50052, running: 'tiny:1b', detail: null } }));
        await new Promise((resolve) => setTimeout(resolve, 150));
        expect((await client.post(`/api/v1/devices/${main.id}/memory`, { model: 'tiny:1b', pooled: true })).data).toMatchObject({ removed: true });
        expect(mainApp.stops).toBe(2);

        // With every computer saying what is free and room to spare, a model that can read more is started with more.
        for (const app of [mainApp, lenderApp]) Object.assign(app, { freeMb: 30000, gpuFreeMb: null, info: { 'general.architecture': 'llama', 'llama.context_length': 131072, 'llama.block_count': 16, 'llama.embedding_length': 2048, 'llama.attention.head_count': 16, 'llama.attention.head_count_kv': 4 } });
        await client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content: 'More room' }, { responseType: 'text', validateStatus: () => true });
        expect(mainApp.runs.at(-1)).toMatchObject({ model: 'tiny:1b', ctx: 32768 });
        expect((await client.get('/api/v1/devices/memory')).data.computers.find((one) => one.id === main.id).models[0].context).toBe(32768);
        await client.post(`/api/v1/devices/${main.id}/memory`, { model: 'tiny:1b', pooled: true });
        // When that start fails, the next one asks for less.
        mainApp.runError = 'out of memory';
        const wide = await client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content: 'Too much' }, { responseType: 'text', validateStatus: () => true });
        expect(String(wide.data)).toMatch(/out of memory Send your message again: it will start with less room\./);
        mainApp.runError = null;
        await client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content: 'Less' }, { responseType: 'text', validateStatus: () => true });
        expect(mainApp.runs.slice(-2).map((run) => run.ctx)).toEqual([32768, 16384]);
        await client.post(`/api/v1/devices/${main.id}/memory`, { model: 'tiny:1b', pooled: true });

        // Too little free memory across the pool is said before anything starts there.
        for (const app of [mainApp, lenderApp]) Object.assign(app, { freeMb: 1500, gpuFreeMb: 100 });
        const before = mainApp.runs.length;
        const tight = await client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content: 'Room?' }, { responseType: 'text', validateStatus: () => true });
        expect(tight.status).toBe(409);
        expect(String(tight.data)).toMatch(/NOT_ENOUGH_MEMORY/);
        expect(mainApp.runs).toHaveLength(before);
        for (const app of [mainApp, lenderApp]) app.freeMb = null;

        // A computer that drops out ends the reply with a plain reason.
        mainApp.poolDown = true;
        const dropped = await client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content: 'Still there?' }, { responseType: 'text', validateStatus: () => true });
        const failed = String(dropped.data).trim().split('\n').map((line) => JSON.parse(line)).find((event) => event.type === 'error');
        expect(failed).toMatchObject({ code: 'POOL_STOPPED', detail: 'The pooled model stopped: the secondary computer at 10.9.4.20 could not be reached for 45 seconds.' });
        expect(failed.message).toMatch(/stopped answering/);

        // A pool that cannot start says what the computer that runs the model said, in the reply and once saved.
        mainApp.poolDown = false;
        mainApp.runError = 'The pooled model could not start: failed to connect to 10.9.4.20:50052';
        mainApp.ws.send(JSON.stringify({ type: 'pool-state', data: { build: 'b12591', role: 'main', setup: 'ready', lending: false, address: null, allow: [], port: 50052, running: null, detail: null } }));
        await new Promise((resolve) => setTimeout(resolve, 200));
        const unstarted = await client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content: 'Start again' }, { responseType: 'text', validateStatus: () => true });
        const refused = String(unstarted.data).trim().split('\n').map((line) => JSON.parse(line)).find((event) => event.type === 'error');
        expect(refused).toMatchObject({ code: 'POOL_FAILED', detail: mainApp.runError });
        const saved = (await client.get(`/api/v1/chats/${made.data.chat.id}`)).data.chat.messages.at(-1);
        expect(saved.error).toMatchObject({ code: 'POOL_FAILED', detail: mainApp.runError });
        mainApp.runError = null;

        // Stop while the pool is still starting the model ends the reply at once, without waiting for the start.
        mainApp.holdRun = true;
        const slow = client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content: 'Slow start' }, { responseType: 'text', validateStatus: () => true });
        for (let tries = 0; tries < 60 && mainApp.runs.length < 7; tries += 1) await new Promise((resolve) => setTimeout(resolve, 50));
        const pressed = Date.now();
        await client.post(`/api/v1/chats/${made.data.chat.id}/stop`);
        await slow;
        expect(Date.now() - pressed).toBeLessThan(3000);
        expect((await client.get(`/api/v1/chats/${made.data.chat.id}`)).data.chat.replying).toBeFalsy();
        mainApp.holdRun = false;
        mainApp.release();

        // With no computer lending, the pool is not offered and a chat on it says why.
        await client.put(`/api/v1/devices/${lender.id}/pool`, { role: 'off' });
        expect(await pickable()).toBeUndefined();
        const notReady = await client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content: 'Anyone?' }, { responseType: 'text', validateStatus: () => true });
        expect(String(notReady.data)).toMatch(/POOL_NOT_READY|pool is not ready/);

        // Another person cannot use this pool.
        await testStartup.loginAsUser('user');
        const theirs = await client.client.post('/api/v1/chats', { model: 'tiny:1b', device: pool.id }, { validateStatus: () => true });
        expect(theirs.status).toBeGreaterThanOrEqual(400);
        await testStartup.loginAsUser('admin');
        await client.put(`/api/v1/devices/${main.id}/pool`, { role: 'off' });
    });

    test('a network check on demand reads each computer again, so one that moved network is seen where it is now', async () => {
        await testStartup.loginAsUser('admin');
        const home = (address) => ({ addresses: [{ address, prefix: 24, interface: 'Wi-Fi', wired: false }] });
        const one = await link('check-one');
        const two = await link('check-two');
        await fakeApp(one.id, one.key, { network: home('10.9.5.10') });
        const twoApp = await fakeApp(two.id, two.key, { network: home('10.9.6.20') });
        const sharing = (pools) => pools.networks.some((group) => group.computers.some((c) => c.id === one.id) && group.computers.some((c) => c.id === two.id));
        let pools = (await client.get('/api/v1/devices/pools')).data;
        for (let tries = 0; tries < 40 && pools.computers.every((c) => c.id !== two.id || !c.reason); tries += 1) pools = (await client.get('/api/v1/devices/pools')).data;
        expect(sharing(pools)).toBe(false);
        // The second computer joins the first one's network; nothing is seen until it is read again.
        twoApp.network = home('10.9.5.20');
        expect(sharing((await client.get('/api/v1/devices/pools')).data)).toBe(false);
        const checked = (await client.post('/api/v1/devices/pools/check', {})).data;
        expect(checked.checkedAt).toBeTruthy();
        expect(sharing(checked)).toBe(true);
        expect(checked.networks.find((group) => group.network === '10.9.5.0/24').computers.map((c) => c.address).sort()).toEqual(['10.9.5.10', '10.9.5.20']);
    });

    test('a hello that cannot be checked just now asks the app to try again instead of forgetting its link', async () => {
        const gateway = new DeviceGateway();
        const closed = [];
        const answer = async (verify) => {
            let handler = null;
            const ws = { once: (event, fn) => { handler = fn; }, close: (code) => closed.push(code), on: () => {}, send: () => {} };
            gateway.handleConnection(ws, verify);
            await handler(JSON.stringify({ type: 'hello', deviceId: 'x', key: 'y' }));
        };
        await answer(async () => { throw new Error('database did not answer'); });
        await answer(async () => null);
        expect(closed).toEqual([1011, 1008]);
    });

    test('online model names are made readable when the service gives none', () => {
        expect(cloudTitle('claude-sonnet-4-5-20250929')).toBe('Claude Sonnet 4.5');
        expect(cloudTitle('models/gemini-2.5-pro')).toBe('Gemini 2.5 Pro');
        expect(cloudTitle('gpt-oss:120b-cloud')).toBe('GPT OSS 120B');
        expect(cloudTitle('grok-4-latest')).toBe('Grok 4');
    });

    test('a computer is shown by a readable name until the person names it', async () => {
        await testStartup.loginAsUser('admin');
        const named = async (id) => (await listed()).find((device) => device.id === id).name;
        const first = await client.post('/api/v1/devices/link', { hostname: 'Davids-MacBook-Pro.local', hardware });
        expect(first.data.device.name).toBe("David's MacBook Pro");
        expect(await named(first.data.device.id)).toBe("David's MacBook Pro");

        // The desktop app sends the computer's own name, which takes the place of the network name.
        const again = await client.post('/api/v1/devices/link', { hostname: 'Davids-MacBook-Pro.local', name: 'Studio Mac', hardware });
        expect(again.data.device.id).toBe(first.data.device.id);
        expect(await named(first.data.device.id)).toBe('Studio Mac');

        // A name the person chose is never replaced.
        await client.put(`/api/v1/devices/${first.data.device.id}`, { name: 'My desk' });
        await client.post('/api/v1/devices/link', { hostname: 'Davids-MacBook-Pro.local', name: 'Studio Mac', hardware });
        expect(await named(first.data.device.id)).toBe('My desk');

        const plain = await client.post('/api/v1/devices/link', { hostname: 'zero-pc', hardware });
        expect(plain.data.device.name).toBe('zero-pc');
    });

    test('a computer that reconnects while still online is not announced as a change', async () => {
        await testStartup.loginAsUser('user');
        const { id, key } = await link('reconnecting-computer');
        const service = getNotificationService();
        const sent = [];
        const real = service.sendToUser.bind(service);
        service.sendToUser = (userId, notification) => {
            if (notification.type === 'device:changed' && notification.data?.deviceId === id) sent.push(notification.data.online);
            return real(userId, notification);
        };
        const pause = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
        try {
            // Once on connecting and once more when its details are in, so a page that read it at once reads its network too.
            await fakeApp(id, key);
            for (let attempt = 0; attempt < 100 && sent.length < 2; attempt++) await pause(10);
            expect(sent).toEqual([true, true]);
            await fakeApp(id, key);
            await pause(150);
            expect(sent).toEqual([true, true]);
        } finally {
            service.sendToUser = real;
        }
    });

    test('the models on a linked computer are listed for the chat picker', async () => {
        await testStartup.loginAsUser('user');
        const { id, key } = await link('picker-computer');
        await fakeApp(id, key);
        const response = await client.client.get('/api/v1/models', through(id));
        expect(response.status).toBe(200);
        expect(response.data.ollamaAvailable).toBe(true);
        expect(response.data.models.map((model) => model.name)).toEqual(['tiny:1b']);
        expect(response.data.models[0].canChat).toBe(true);
        expect(response.data.device).toBe(id);
    });
    const until = async (check) => {
        for (let attempt = 0; attempt < 60; attempt += 1) {
            if (await check()) return true;
            await new Promise((resolve) => setTimeout(resolve, 50));
        }
        return false;
    };

    beforeAll(async () => {
        await Device.deleteMany({ kind: 'companion' });
    });

    beforeEach(() => {
        setOllamaClientFactory(simpleOllama());
    });

    afterAll(async () => {
        delete process.env.LOCAL_DEVICE;
        process.env.LOCAL_DEVICE = 'true';
        for (const ws of open) ws.close();
        await Device.deleteMany({ kind: 'companion' });
    });

    test('linking needs sign-in and a computer name', async () => {
        client.clearCookies();
        client.authenticatedAs = null;
        expect((await client.post('/api/v1/devices/link', { hostname: 'laptop' })).status).toBe(401);
        await testStartup.loginAsUser('user');
        expect((await client.post('/api/v1/devices/link', {})).status).toBe(400);
        expect((await client.post('/api/v1/devices/link', { hostname: 'laptop', hardware: { memoryMb: 'lots' } })).status).toBe(400);
    });

    test('a linked computer is listed for its owner as offline, and its key is never stored or shown', async () => {
        await testStartup.loginAsUser('user');
        const { id, key } = await link();
        expect(key).toMatch(/^[0-9a-f]{64}$/);

        const mine = (await listed()).find((device) => device.id === id);
        expect(mine).toMatchObject({ kind: 'companion', name: 'laptop', online: false, service: 'ai-base' });
        expect(mine.hardware.memoryMb).toBe(16384);
        expect(mine.ollama.available).toBe(false);
        expect(JSON.stringify(mine)).not.toContain(key);

        const stored = await Device.findById(id).select('+keyHash');
        expect(stored.keyHash).toHaveLength(64);
        expect(stored.keyHash).not.toBe(key);
        expect(String(stored.registeredBy)).toBe(String(testStartup.user.id || testStartup.user._id || stored.registeredBy));
    });

    test('another person cannot see, read, change or remove it', async () => {
        await testStartup.loginAsUser('user');
        const { id } = await link();

        await testStartup.loginAsUser('creator');
        expect((await listed()).some((device) => device.id === id)).toBe(false);
        expect((await client.get(`/api/v1/devices/${id}`)).status).toBe(404);
        expect((await client.delete(`/api/v1/devices/${id}`)).status).toBe(404);
        const status = await client.client.get('/api/v1/setup/status', through(id));
        expect(status.data.device?.id).not.toBe(id);

        await testStartup.loginAsUser('admin');
        expect((await client.put(`/api/v1/devices/${id}`, { name: 'Taken' })).status).toBe(404);
        expect(await Device.exists({ _id: id })).toBeTruthy();
    });

    test('the same computer name under two accounts makes two separate devices', async () => {
        await testStartup.loginAsUser('user');
        const first = await link('shared-name');
        await testStartup.loginAsUser('creator');
        const second = await link('shared-name');
        expect(second.id).not.toBe(first.id);
    });

    test('a wrong key, an unknown device and a silent connection are all turned away', async () => {
        await testStartup.loginAsUser('user');
        const { id } = await link();
        expect((await fakeApp(id, 'f'.repeat(64))).welcomed).toBe(false);
        expect((await fakeApp('0'.repeat(24), 'f'.repeat(64))).welcomed).toBe(false);
        expect((await fakeApp('not-an-id', 'x')).welcomed).toBe(false);
        expect((await listed()).find((device) => device.id === id).online).toBe(false);
    });

    test('with the right key the computer comes online and requests travel through it', async () => {
        await testStartup.loginAsUser('user');
        const { id, key } = await link();
        const app = await fakeApp(id, key);
        expect(app.welcomed).toBe(true);

        const mine = (await listed()).find((device) => device.id === id);
        expect(mine.online).toBe(true);
        expect(mine.ollama).toMatchObject({ available: true, version: '9.9.9', modelCount: 1 });

        const status = await client.client.get('/api/v1/setup/status', through(id));
        expect(status.status).toBe(200);
        expect(status.data.device).toMatchObject({ id, kind: 'companion' });
        expect(status.data.ollama).toMatchObject({ available: true, version: '9.9.9', modelCount: 1 });
        expect(status.data.steps).toEqual({ ollama: true, device: true, model: true });

        const running = await client.client.get('/api/v1/models/running', through(id));
        expect(running.status).toBe(200);
        expect(app.requests).toEqual(expect.arrayContaining(['GET /api/version', 'GET /api/tags', 'GET /api/ps']));

        const withoutHeader = await client.get('/api/v1/setup/status');
        expect(withoutHeader.data.device.kind).toBe('local');
    });

    test('one computer without Ollama is not a problem while another can run models', async () => {
        await testStartup.loginAsUser('user');
        const { id, key } = await link('works');
        const app = await fakeApp(id, key);

        setOllamaClientFactory(simpleOllama({ up: false }));
        const status = await client.get('/api/v1/setup/status');
        expect(status.data.ollama).toMatchObject({ available: false, code: 'OLLAMA_DOWN' });
        expect(status.data.account).toEqual({ available: true });
        expect(status.data.ready).toBe(id);

        for (const ws of open) ws.close();
        await app.closed;
        expect(await until(async () => (await listed()).every((device) => device.kind === 'local' || !device.online))).toBe(true);
        const none = await client.get('/api/v1/setup/status');
        expect(none.data.ready).toBeNull();
        expect(none.data.account).toMatchObject({ available: false, code: 'NOTHING_READY' });
        expect(none.data.account.message).not.toMatch(/this device/i);
    });

    test('reading the hardware again asks the computer itself', async () => {
        await testStartup.loginAsUser('admin');
        const { id, key } = await link('workstation');
        await fakeApp(id, key);
        const response = await client.post(`/api/v1/devices/${id}/detect`, {});
        expect(response.status).toBe(200);
        expect(response.data.device.hardware.memoryMb).toBe(32768);
    });

    test('when the app disconnects the computer goes offline and requests to it fail plainly', async () => {
        await testStartup.loginAsUser('user');
        const { id, key } = await link();
        const app = await fakeApp(id, key);
        app.ws.close();
        await app.closed;
        expect(await until(async () => (await listed()).find((device) => device.id === id).online === false)).toBe(true);

        const status = await client.client.get('/api/v1/setup/status', through(id));
        expect(status.data.ollama).toMatchObject({ available: false, code: 'DEVICE_OFFLINE' });
        const models = await client.client.get('/api/v1/models/running', through(id));
        expect(models.status).toBe(503);
        expect(models.data.code).toBe('DEVICE_OFFLINE');
    });

    test('linking again replaces the key, so the old one stops working', async () => {
        await testStartup.loginAsUser('user');
        const first = await link();
        const app = await fakeApp(first.id, first.key);
        const second = await link();
        expect(second.id).toBe(first.id);
        expect(second.key).not.toBe(first.key);
        await app.closed;
        expect((await fakeApp(first.id, first.key)).welcomed).toBe(false);
        expect((await fakeApp(second.id, second.key)).welcomed).toBe(true);
    });

    test('signing out of the desktop app takes the computer off the account, but a dropped connection does not', async () => {
        await testStartup.loginAsUser('user');
        const kept = await link('just-offline');
        const dropped = await fakeApp(kept.id, kept.key);
        dropped.ws.close();
        await dropped.closed;
        expect(await until(async () => (await listed()).find((device) => device.id === kept.id)?.online === false)).toBe(true);

        const leaving = await link('signing-out');
        const app = await fakeApp(leaving.id, leaving.key);
        app.ws.send(JSON.stringify({ type: 'goodbye' }));
        app.ws.close();
        await app.closed;
        expect(await until(async () => !(await listed()).some((device) => device.id === leaving.id))).toBe(true);
        expect(await Device.exists({ _id: leaving.id })).toBeNull();
        expect((await fakeApp(leaving.id, leaving.key)).welcomed).toBe(false);
        expect(await Device.exists({ _id: kept.id })).toBeTruthy();
    });

    test('the same model can be downloading on two computers, each with its own list', async () => {
        await testStartup.loginAsUser('admin');
        const model = 'shared-model:1b';
        await Download.deleteMany({ model });
        const { id, key } = await link('second-computer');
        const app = await fakeApp(id, key, { holdPull: true });

        const standIn = String((await Device.findOne({ kind: 'local', service: 'ai-base' }))._id);
        const onServer = await client.client.post('/api/v1/models/pull', { name: model }, through(standIn));
        const onLinked = await client.client.post('/api/v1/models/pull', { name: model }, through(id));
        expect(onServer.status).toBe(202);
        expect(onLinked.status).toBe(202);
        expect(onLinked.data.download.id).not.toBe(onServer.data.download.id);
        expect(onServer.data.download.device).toBeNull();
        expect(onLinked.data.download.device).toBe(id);

        const again = await client.client.post('/api/v1/models/pull', { name: model }, through(id));
        expect(again.data.download.id).toBe(onLinked.data.download.id);

        const serverList = (await client.get('/api/v1/models/downloads')).data.downloads.filter((job) => job.model === model);
        const linkedList = (await client.client.get('/api/v1/models/downloads', through(id))).data.downloads.filter((job) => job.model === model);
        expect(serverList.map((job) => job.id)).toEqual([onServer.data.download.id]);
        expect(linkedList.map((job) => job.id)).toEqual([onLinked.data.download.id]);

        await testStartup.loginAsUser('creator');
        const others = (await client.client.get('/api/v1/models/downloads', through(id))).data.downloads;
        expect(others.some((job) => job.id === onLinked.data.download.id)).toBe(false);
        app.release();
        await downloads.settled(onServer.data.download.id).catch(() => {});
        await downloads.settled(onLinked.data.download.id).catch(() => {});
        await Download.deleteMany({ model });
    });

    test('a chat remembers its computer and uses it without being told again', async () => {
        await testStartup.loginAsUser('user');
        const { id, key } = await link('chat-computer');
        const app = await fakeApp(id, key);

        const created = await client.post('/api/v1/chats', { device: id, model: 'tiny:1b' });
        expect(created.status).toBe(201);
        expect(created.data.chat.device).toBe(id);

        app.requests.length = 0;
        const opened = await client.get(`/api/v1/chats/${created.data.chat.id}`);
        expect(opened.data.chat.device).toBe(id);
        expect(app.requests.some((request) => request.startsWith('POST /api/show'))).toBe(true);

        const plain = await client.post('/api/v1/chats', { model: 'tiny:1b' });
        expect(plain.data.chat.device).toBeNull();
        app.requests.length = 0;
        await client.get(`/api/v1/chats/${plain.data.chat.id}`);
        expect(app.requests).toEqual([]);

        const cleared = await client.patch(`/api/v1/chats/${created.data.chat.id}`, { device: null });
        expect(cleared.data.chat.device).toBeNull();
        expect((await client.patch(`/api/v1/chats/${created.data.chat.id}`, { device: id })).data.chat.device).toBe(id);
    });

    test('a chat cannot be put on another person\'s computer', async () => {
        await testStartup.loginAsUser('user');
        const { id } = await link('not-yours');
        await testStartup.loginAsUser('creator');
        expect((await client.post('/api/v1/chats', { device: id })).status).toBe(404);
        const mine = await client.post('/api/v1/chats', {});
        expect((await client.patch(`/api/v1/chats/${mine.data.chat.id}`, { device: id })).status).toBe(404);
        expect((await client.patch(`/api/v1/chats/${mine.data.chat.id}`, { device: 'not-an-id' })).status).toBe(400);
    });

    test('a message is refused when the model is larger than what its computer has free right now', async () => {
        await testStartup.loginAsUser('user');
        const { id, key } = await link('nearly-full');
        await Device.updateOne({ _id: id }, { $set: { overrides: { memoryMb: 32768, gpuMemoryMb: 8192, gpuName: 'Small card' } } });
        const app = await fakeApp(id, key);
        app.tags = { models: [{ ...TAGS.models[0], name: 'big:30b', model: 'big:30b', size: 19 * 1024 * MB }] };
        const chat = (await client.post('/api/v1/chats', { device: id, model: 'big:30b' })).data.chat;
        const say = (body) => client.client.post(`/api/v1/chats/${chat.id}/messages`, body, { responseType: 'text', validateStatus: () => true });

        app.freeMb = 9000;
        const refused = await say({ content: 'hi' });
        expect(refused.status).toBe(409);
        expect(String(refused.data)).toMatch(/NOT_ENOUGH_MEMORY/);
        expect(String(refused.data)).toMatch(/big:30b needs about 22 GB and .* has about 13 GB free/);
        expect(app.requests).not.toContain('POST /api/chat');

        // What Ollama would unload to make room counts as free.
        app.running = [{ name: 'other:13b', size: 15000 * MB, size_vram: 5000 * MB }];
        expect((await say({ content: 'hi' })).status).toBe(200);
        expect(app.requests).toContain('POST /api/chat');

        // Another program, such as a game, on the graphics card counts too.
        app.running = [];
        app.freeMb = 18500;
        expect((await say({ content: 'hi' })).status).toBe(200);
        app.gpuFreeMb = 500;
        expect((await say({ content: 'hi' })).status).toBe(409);

        // A desktop app too old to say what is free is judged by the computer's whole memory.
        app.freeMb = null;
        expect((await say({ content: 'hi' })).status).toBe(200);
    });

    test('a paused computer stays connected, is given no work, and works again when resumed', async () => {
        await testStartup.loginAsUser('user');
        const { id, key } = await link('pause-me');
        const app = await fakeApp(id, key);

        app.requests.length = 0;
        const paused = await client.post(`/api/v1/devices/${id}/pause`, {});
        expect(paused.status).toBe(200);
        expect(paused.data.device).toMatchObject({ id, paused: true, online: true });
        expect(paused.data.device.ollama).toMatchObject({ available: false, paused: true });
        expect(app.requests).toContain('GET /api/ps');
        expect((await Device.findById(id)).paused).toBe(true);

        app.requests.length = 0;
        const mine = (await listed()).find((device) => device.id === id);
        expect(mine).toMatchObject({ paused: true, online: true });
        const refused = await client.client.get('/api/v1/models/running', through(id));
        expect(refused.status).toBe(503);
        expect(refused.data).toMatchObject({ code: 'DEVICE_PAUSED' });
        expect(refused.data.message).toMatch(/paused/i);
        const status = await client.client.get('/api/v1/setup/status', through(id));
        expect(status.data.ollama).toMatchObject({ available: false, code: 'DEVICE_PAUSED' });
        expect(app.requests).toEqual([]);

        const resumed = await client.post(`/api/v1/devices/${id}/resume`, {});
        expect(resumed.data.device).toMatchObject({ paused: false });
        expect(resumed.data.device.ollama).toMatchObject({ available: true });
        expect((await client.client.get('/api/v1/models/running', through(id))).status).toBe(200);

        await testStartup.loginAsUser('creator');
        expect((await client.post(`/api/v1/devices/${id}/pause`, {})).status).toBe(404);
        expect((await Device.findById(id)).paused).toBe(false);
    });

    // Stands in for a desktop app whose computer can chat and download, and whose connection can be cut part-way.
    const workingApp = (deviceId, key, { cutPull = false, cutChat = false, hello = {}, holdChat = null } = {}) => new Promise((resolve) => {
        const ws = new WebSocket(`ws://localhost:${testStartup.port}/devices`);
        const app = { ws, requests: [], closed: new Promise((done) => ws.addEventListener('close', done)) };
        open.push(ws);
        const say = (message) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(message));
        const head = (id, status = 200, type = 'application/json') => say({ id, type: 'head', status, headers: { 'content-type': type } });
        const piece = (id, value) => say({ id, type: 'chunk', data: Buffer.from(typeof value === 'string' ? value : `${JSON.stringify(value)}\n`).toString('base64') });
        const whole = (id, body) => {
            head(id);
            piece(id, JSON.stringify(body));
            say({ id, type: 'end' });
        };
        ws.addEventListener('open', () => say({ type: 'hello', deviceId, key, ...hello }));
        ws.addEventListener('close', () => resolve(app));
        ws.addEventListener('message', (event) => {
            const message = JSON.parse(event.data);
            if (message.type === 'cancel') (app.cancelled ||= []).push(message.id);
            if (message.type === 'welcome') {
                app.welcome = message;
                return resolve(app);
            }
            if (message.type === 'ask') return say({ id: message.id, type: 'answer', data: message.what === 'disk' ? { diskFreeMb: 900000, diskTotalMb: 1000000 } : { ...hardware, memoryMb: 32768 } });
            if (message.type !== 'request') return undefined;
            app.requests.push(`${message.method} ${message.path}`);
            if (message.path === '/api/version') return whole(message.id, { version: '9.9.9' });
            if (message.path === '/api/tags') return whole(message.id, TAGS);
            if (message.path === '/api/ps') return whole(message.id, { models: [] });
            if (message.path === '/api/show') return whole(message.id, { capabilities: ['completion'], details: { parameter_size: '1B' }, model_info: { 'tiny.context_length': 8192 } });
            if (message.path === '/api/pull') {
                head(message.id, 200, 'application/x-ndjson');
                piece(message.id, { status: 'pulling manifest' });
                piece(message.id, { status: 'downloading', digest: 'sha256:abc', total: 1000, completed: 400 });
                if (cutPull) return setTimeout(() => ws.close(), 60);
                piece(message.id, { status: 'downloading', digest: 'sha256:abc', total: 1000, completed: 1000 });
                piece(message.id, { status: 'success' });
                return say({ id: message.id, type: 'end' });
            }
            if (message.path === '/api/chat' && holdChat) return holdChat(message, app);
            if (message.path === '/api/chat') {
                head(message.id, 200, 'application/x-ndjson');
                piece(message.id, { model: 'tiny:1b', message: { role: 'assistant', content: 'Half an ' }, done: false });
                if (cutChat) return setTimeout(() => ws.close(), 60);
                piece(message.id, { model: 'tiny:1b', message: { role: 'assistant', content: 'answer.' }, done: false });
                piece(message.id, { model: 'tiny:1b', message: { role: 'assistant', content: '' }, done: true, eval_count: 3, eval_duration: 1000000 });
                return say({ id: message.id, type: 'end' });
            }
            head(message.id, 404);
            piece(message.id, '{"error":"not found"}');
            return say({ id: message.id, type: 'end' });
        });
    });

    test('a download whose computer drops off fails plainly, then carries on when the computer returns', async () => {
        await Download.deleteMany({});
        await testStartup.loginAsUser('admin');
        const { id, key } = await link('drops-mid-download');
        const first = await workingApp(id, key, { cutPull: true });

        const started = await client.client.post('/api/v1/models/pull', { name: 'someone/unlisted:q4' }, through(id));
        expect(started.status).toBe(202);
        const jobId = started.data.download.id;
        await first.closed;
        expect(await until(async () => (await Download.findById(jobId)).status === 'failed')).toBe(true);
        const failed = await Download.findById(jobId);
        expect(failed.errorCode).toBe('DEVICE_OFFLINE');
        expect(failed.completedBytes).toBe(400);
        expect(new OllamaError(failed.errorCode).message).toMatch(/not connected/i);

        const second = await workingApp(id, key);
        expect(await until(async () => (await Download.findById(jobId)).status === 'completed')).toBe(true);
        expect(second.requests).toContain('POST /api/pull');
        const done = await Download.findById(jobId);
        expect(done.errorCode).toBeNull();
        expect(done.completedBytes).toBe(1000);
        expect(String(done.device)).toBe(id);
    });

    test('a download that failed for another reason is not started again when the computer returns', async () => {
        await Download.deleteMany({});
        await testStartup.loginAsUser('admin');
        const { id, key } = await link('no-auto-resume');
        const owner = (await Device.findById(id)).registeredBy;
        const old = await Download.create({ model: 'someone/old:q4', device: id, status: 'failed', errorCode: 'DEVICE_OFFLINE', requestedBy: owner, finishedAt: new Date(Date.now() - 2 * 60 * 60 * 1000) });
        const other = await Download.create({ model: 'someone/full:q4', device: id, status: 'failed', errorCode: 'DISK_FULL', requestedBy: owner, finishedAt: new Date() });
        const app = await workingApp(id, key);
        await new Promise((resolve) => setTimeout(resolve, 400));
        expect(app.requests).not.toContain('POST /api/pull');
        expect((await Download.findById(old.id)).status).toBe('failed');
        expect((await Download.findById(other.id)).status).toBe('failed');
    });

    test('a reply whose computer drops off keeps what was written and ends with a plain reason', async () => {
        await testStartup.loginAsUser('user');
        const { id, key } = await link('drops-mid-reply');
        const app = await workingApp(id, key, { cutChat: true });
        const chat = (await client.post('/api/v1/chats', { device: id, model: 'tiny:1b' })).data.chat;

        const response = await client.post(`/api/v1/chats/${chat.id}/messages`, { content: 'say something long' }, { responseType: 'text', transformResponse: [(data) => data] });
        expect(response.status).toBe(200);
        const pieces = String(response.data).split('\n').filter(Boolean).map((line) => JSON.parse(line));
        expect(pieces.filter((piece) => piece.type === 'token').map((piece) => piece.text).join('')).toBe('Half an ');
        await app.closed;

        const saved = (await client.get(`/api/v1/chats/${chat.id}`)).data.chat;
        const last = saved.messages[saved.messages.length - 1];
        expect(last).toMatchObject({ role: 'assistant', content: 'Half an ' });
        expect(last.error).toMatchObject({ code: 'DEVICE_OFFLINE' });
        expect(last.error.message).toMatch(/not connected/i);
        expect(saved.replying).toBe(false);

        await workingApp(id, key);
        const again = await client.post(`/api/v1/chats/${chat.id}/messages`, { regenerate: true }, { responseType: 'text', transformResponse: [(data) => data] });
        expect(again.status).toBe(200);
        const after = (await client.get(`/api/v1/chats/${chat.id}`)).data.chat;
        expect(after.messages[after.messages.length - 1]).toMatchObject({ role: 'assistant', content: 'Half an answer.' });
        expect(after.messages[after.messages.length - 1].error).toBeNull();
    });

    test('a reply goes on when its computer comes back: only the step being written is asked again', async () => {
        await testStartup.loginAsUser('admin');
        const { id, key } = await link('drops-and-returns');
        const app = await workingApp(id, key, { cutChat: true });
        const chat = (await client.post('/api/v1/chats', { device: id, model: 'tiny:1b' })).data.chat;
        const pending = client.post(`/api/v1/chats/${chat.id}/messages`, { content: 'say something long' }, { responseType: 'text', transformResponse: [(data) => data] });
        await app.closed;
        const back = await workingApp(id, key);
        const pieces = String((await pending).data).split('\n').filter(Boolean).map((line) => JSON.parse(line));
        expect(pieces.some((piece) => piece.type === 'note' && /^The link to your computer dropped/.test(piece.text))).toBe(true);
        expect(pieces.at(-1)).toMatchObject({ type: 'done', reply: { content: 'Half an answer.', error: null } });
        expect(back.requests.filter((one) => one === 'POST /api/chat')).toHaveLength(1);
    });

    test('an app that keeps the model writing while its link is down hands over the rest, and nothing is asked again or taken twice', async () => {
        await testStartup.loginAsUser('admin');
        const { id, key } = await link('keeps-writing');
        const line = (value) => Buffer.from(`${JSON.stringify(value)}\n`).toString('base64');
        const part = (content) => line({ model: 'tiny:1b', message: { role: 'assistant', content }, done: false });
        let asked = null;
        let pieces = [];
        const holdChat = (message, app) => {
            asked = message.id;
            pieces = [{ type: 'head', status: 200, headers: { 'content-type': 'application/x-ndjson' } }, { type: 'chunk', data: part('One ') }, { type: 'chunk', data: part('two ') }]
                .map((one, at) => ({ id: asked, n: at + 1, ...one }));
            for (const one of pieces) app.ws.send(JSON.stringify(one));
            setTimeout(() => app.ws.close(), 80);
        };
        const first = await workingApp(id, key, { hello: { resume: true }, holdChat });
        expect(first.welcome.session).toEqual(expect.any(String));
        const chat = (await client.post('/api/v1/chats', { device: id, model: 'tiny:1b' })).data.chat;
        const pending = client.post(`/api/v1/chats/${chat.id}/messages`, { content: 'count' }, { responseType: 'text', transformResponse: [(data) => data] });
        await first.closed;
        // Meanwhile the model went on writing; on return the server says what it has, and is sent the last piece it had too.
        const back = await workingApp(id, key, { hello: { resume: true, session: first.welcome.session, held: [asked, '999999'] } });
        expect(back.welcome.have).toEqual({ [asked]: 3 });
        const rest = [pieces[2], { id: asked, n: 4, type: 'chunk', data: part('three.') }, { id: asked, n: 5, type: 'chunk', data: line({ model: 'tiny:1b', message: { role: 'assistant', content: '' }, done: true, eval_count: 3, eval_duration: 1000000 }) }, { id: asked, n: 6, type: 'end' }];
        for (const one of rest) back.ws.send(JSON.stringify(one));
        const events = String((await pending).data).split('\n').filter(Boolean).map((one) => JSON.parse(one));
        expect(events.at(-1)).toMatchObject({ type: 'done', reply: { content: 'One two three.' } });
        expect(events.some((event) => event.type === 'replace' || /link to your computer/.test(event.text || ''))).toBe(false);
        expect(back.requests.some((one) => one === 'POST /api/chat')).toBe(false);

        // An app that lost what it was asked (it was restarted) makes the step be asked again.
        const third = await workingApp(id, key, { hello: { resume: true, session: first.welcome.session, held: [] }, holdChat });
        const again = client.post(`/api/v1/chats/${chat.id}/messages`, { regenerate: true }, { responseType: 'text', transformResponse: [(data) => data] });
        await third.closed;
        const fresh = await workingApp(id, key, { hello: { resume: true } });
        expect(String((await again).data)).toMatch(/Half an answer\./);
        expect(fresh.welcome.have).toEqual({});

        // Stopped while the link is down: the app is told nothing is wanted of it any more.
        const fourth = await workingApp(id, key, { hello: { resume: true }, holdChat });
        const stopped = client.post(`/api/v1/chats/${chat.id}/messages`, { regenerate: true }, { responseType: 'text', transformResponse: [(data) => data] });
        await fourth.closed;
        await client.post(`/api/v1/chats/${chat.id}/stop`);
        await stopped;
        const last = await workingApp(id, key, { hello: { resume: true, session: fourth.welcome.session, held: [asked] } });
        expect(last.welcome.have).toEqual({});
    });

    test('why a link closed is said, with how long it lasted, and a computer may miss two checks', async () => {
        const gateway = new DeviceGateway();
        gateway.pingMs = 30;
        const ends = [];
        gateway.on('closed', (deviceId, about) => ends.push({ deviceId, ...about }));
        const sent = [];
        const handlers = {};
        const ws = { on: (event, fn) => { handlers[event] = fn; }, send: (text) => sent.push(JSON.parse(text)), close: () => {}, ping: () => {}, terminate: () => handlers.close(1006, '') };
        gateway.attach('quiet', ws, { resume: true });
        await new Promise((resolve) => setTimeout(resolve, 75));
        expect(ends).toEqual([]);
        handlers.pong();
        await new Promise((resolve) => setTimeout(resolve, 45));
        expect(ends).toEqual([]);
        await new Promise((resolve) => setTimeout(resolve, 200));
        expect(ends).toEqual([{ deviceId: 'quiet', code: 1006, reason: '', missed: 3, seconds: 0, replaced: false, held: 0 }]);
        expect(sent.filter((one) => one.type === 'beat').length).toBeGreaterThanOrEqual(3);
    });

    test('removing a computer disconnects it and cancels its key', async () => {
        await testStartup.loginAsUser('user');
        const { id, key } = await link('to-remove');
        const app = await fakeApp(id, key);
        expect((await client.delete(`/api/v1/devices/${id}`)).status).toBe(200);
        await app.closed;
        expect(await Device.exists({ _id: id })).toBeNull();
        expect((await fakeApp(id, key)).welcomed).toBe(false);
    });

    test('the server\'s own computer cannot be removed', async () => {
        await testStartup.loginAsUser('admin');
        const local = (await listed()).find((device) => device.kind === 'local');
        expect((await client.delete(`/api/v1/devices/${local.id}`)).status).toBe(404);
    });

    test('an Apple-chip Mac shows its built-in graphics even when its app reported none', async () => {
        await testStartup.loginAsUser('user');
        const reported = { ...hardware, platform: 'darwin', gpus: [], gpuMemoryMb: 0 };
        const mac = await client.post('/api/v1/devices/link', { hostname: 'apple-mac', hardware: { ...reported, cpu: 'Apple M3 Pro', memoryMb: 18432 } });
        const intel = await client.post('/api/v1/devices/link', { hostname: 'intel-mac', hardware: { ...reported, cpu: 'Intel(R) Core(TM) i7-9750H', memoryMb: 16384 } });
        const devices = await listed();
        const shown = (id) => devices.find((device) => device.id === id).hardware;

        expect(shown(mac.data.device.id)).toMatchObject({ gpuName: 'Apple M3 Pro built-in graphics', gpuMemoryMb: 12288, hasGpu: true });
        expect(shown(intel.data.device.id)).toMatchObject({ gpuName: null, gpuMemoryMb: 0, hasGpu: false });
    });

    test('a browser on another address is allowed to send the chosen device with its requests', async () => {
        const origin = process.env.ALLOWED_ORIGINS.split(',')[0].trim();
        const preflight = await fetch(`http://localhost:${testStartup.port}/api/v1/devices`, {
            method: 'OPTIONS',
            headers: { Origin: origin, 'Access-Control-Request-Method': 'GET', 'Access-Control-Request-Headers': 'x-mollama-device' }
        });
        expect(preflight.status).toBe(200);
        expect(preflight.headers.get('access-control-allow-origin')).toBe(origin);
        expect(preflight.headers.get('access-control-allow-headers').toLowerCase()).toContain('x-mollama-device');
    });

    test('no running server counts as a computer, in development, staging or production, whatever its settings say', async () => {
        await testStartup.loginAsUser('admin');
        const kinds = async () => (await listed()).map((device) => device.kind);
        const before = { local: process.env.LOCAL_DEVICE, mode: process.env.NODE_ENV };
        try {
            expect(await kinds()).toContain('local');
            for (const mode of ['development', 'staging', 'production']) {
                process.env.NODE_ENV = mode;
                for (const setting of [undefined, '', 'false', 'true']) {
                    if (setting === undefined) delete process.env.LOCAL_DEVICE;
                    else process.env.LOCAL_DEVICE = setting;
                    expect(await kinds()).not.toContain('local');
                    const status = await client.get('/api/v1/setup/status');
                    expect(status.data.device?.kind).not.toBe('local');
                }
            }
        } finally {
            process.env.NODE_ENV = before.mode;
            process.env.LOCAL_DEVICE = before.local;
        }
    });

    test('with the server\'s own computer switched off, only linked computers count', async () => {
        await Device.deleteMany({ kind: 'companion' });
        process.env.LOCAL_DEVICE = 'false';
        try {
            await testStartup.loginAsUser('creator');
            expect(await listed()).toEqual([]);
            const none = await client.get('/api/v1/setup/status');
            expect(none.data.device).toBeNull();
            expect(none.data.ollama).toMatchObject({ available: false, code: 'NO_DEVICE' });
            expect(none.data.account).toMatchObject({ available: false, code: 'NO_DEVICE' });
            const refused = await client.get('/api/v1/models/running');
            expect(refused.status).toBe(503);
            expect(refused.data.code).toBe('NO_DEVICE');

            const { id, key } = await link('only-one');
            const offline = await client.get('/api/v1/setup/status');
            expect(offline.data.ollama.code).toBe('DEVICE_OFFLINE');

            await fakeApp(id, key);
            const devices = await listed();
            expect(devices.map((device) => device.kind)).toEqual(['companion']);
            const ready = await client.get('/api/v1/setup/status');
            expect(ready.data.device).toMatchObject({ id, kind: 'companion' });
            expect(ready.data.ollama.available).toBe(true);
            expect(ready.data.ready).toBe(id);
        } finally {
            process.env.LOCAL_DEVICE = 'true';
        }
    });

    // Stage 5G. Hyperstack and Stripe are stand-ins here: no machine is rented and no request leaves this computer.
    describe('Rented computers', () => {
        // The rentals tests below run with every role given the right to rent; keeping it to admins has a test of its own.
        const OTHERS = [ROLES.SUPER_CREATOR, ROLES.CREATOR, ROLES.USER];
        const openRenting = () => OTHERS.forEach((role) => { if (!RIGHT_ASSIGNMENT[role].includes(RIGHTS.RENT_COMPUTERS)) RIGHT_ASSIGNMENT[role].push(RIGHTS.RENT_COMPUTERS); });
        const closeRenting = () => OTHERS.forEach((role) => { RIGHT_ASSIGNMENT[role] = RIGHT_ASSIGNMENT[role].filter((right) => right !== RIGHTS.RENT_COMPUTERS); });
        beforeAll(openRenting);
        afterAll(closeRenting);
        const SETTINGS = { HYPERSTACK_API_KEY: 'hs_test_standin', HYPERSTACK_ENVIRONMENT: 'mollama-test', HYPERSTACK_KEY_NAME: 'mollama-key', RENTAL_SERVER_URL: 'https://server.mollama.test', RENTAL_LABEL: 'Test' };
        const L40_PRICE = 131;
        const hs = { machines: new Map(), calls: [], next: 7000, credit: 50, canCreate: true, refuseDelete: false, failCreate: null, down: false, bills: new Map() };
        const answer = (body, status = 200) => Response.json(body, { status });
        const flavor = (name, gpu, extra = {}) => ({ name, gpu, gpu_count: 1, cpu: 28, ram: 58, disk: 100, region_name: 'CANADA-1', stock_available: true, ...extra });
        const standIn = async (url, options = {}) => {
            const { pathname, searchParams } = new URL(url);
            const path = pathname.replace('/v1', '');
            const method = options.method || 'GET';
            hs.calls.push({ method, path, key: options.headers?.api_key, body: options.body ? JSON.parse(options.body) : null });
            if (hs.down) throw new Error('fetch failed');
            const one = path.match(/^\/core\/virtual-machines\/(\d+)$/);
            const bill = path.match(/^\/billing\/billing\/history\/virtual-machine\/(\d+)$/);
            if (path === '/core/environments') return answer({ status: true, environments: [{ name: 'someone-else', region: 'NORWAY-1' }, { name: SETTINGS.HYPERSTACK_ENVIRONMENT, region: 'CANADA-1' }] });
            if (path === '/core/flavors') {
                return answer({ status: true, data: [
                    { gpu: 'L40', region_name: 'CANADA-1', flavors: [flavor('n3-L40x1', 'L40'), flavor('n3-L40x1-spot', 'L40'), flavor('n3-L40x2', 'L40', { gpu_count: 2, stock_available: false })] },
                    { gpu: 'H100-80G-PCIe', region_name: 'CANADA-1', flavors: [flavor('n3-H100x1', 'H100-80G-PCIe')] },
                    { gpu: 'A100-80G-PCIe', region_name: 'NORWAY-1', flavors: [flavor('n3-A100x1', 'A100-80G-PCIe', { region_name: 'NORWAY-1' })] },
                    { gpu: '', region_name: 'CANADA-1', flavors: [flavor('n1-cpu-small', '', { gpu_count: 0 })] }
                ] });
            }
            if (path === '/pricebook') return answer([{ name: 'L40', value: '1.000000000' }, { name: 'H100-80G-PCIe', value: '2.500000000' }, { name: 'A100-80G-PCIe', value: '1.350000000' }, { name: 'PublicIP', value: '0.006720000' }]);
            if (path === '/billing/user-credit/credit') return answer({ status: true, data: { credit: hs.credit, threshold: 0, can_create_instance: hs.canCreate } });
            if (path === '/core/virtual-machines' && method === 'POST') {
                if (hs.failCreate) return answer({ status: false, message: hs.failCreate, error_reason: 'bad_request' }, 400);
                const id = hs.next += 1;
                const body = JSON.parse(options.body);
                hs.machines.set(id, { id, name: body.name, status: 'CREATING', labels: body.labels, created_at: new Date().toISOString(), body });
                return answer({ status: true, message: 'VM is scheduled for creation.', instances: [{ id, name: body.name, status: 'CREATING' }] });
            }
            if (path === '/core/virtual-machines') {
                const search = searchParams.get('search') || '';
                return answer({ status: true, instances: [...hs.machines.values()].filter((machine) => machine.name.includes(search)).map(({ body, ...machine }) => machine) });
            }
            if (one && method === 'DELETE') {
                const machine = hs.machines.get(Number(one[1]));
                if (!machine) return answer({ status: false, message: 'VM does not exist.', error_reason: 'not_found' }, 404);
                if (hs.refuseDelete) return answer({ status: false, message: 'The VM is still being created.', error_reason: 'bad_request' }, 400);
                machine.status = 'DELETING';
                return answer({ status: true, message: 'Instance is being deleted.' });
            }
            if (one) {
                const machine = hs.machines.get(Number(one[1]));
                if (!machine) return answer({ status: false, message: `VM ${one[1]} does not exist.`, error_reason: 'not_found' }, 404);
                if (machine.status === 'DELETING') {
                    hs.machines.delete(machine.id);
                    return answer({ status: false, message: `VM ${one[1]} does not exist.`, error_reason: 'not_found' }, 404);
                }
                return answer({ status: true, instance: { id: machine.id, name: machine.name, status: machine.status } });
            }
            if (bill) return hs.bills.has(Number(bill[1])) ? answer({ status: true, billing_history_vm_details: { billing_history: [{ metrics: { incurred_bill: hs.bills.get(Number(bill[1])) } }] } }) : answer({ status: false }, 500);
            return answer({ status: false, message: 'Unknown path' }, 404);
        };

        const kept = {};
        const any = { validateStatus: () => true };
        const credit = async (userId, cents) => {
            const { balance } = await balanceOf(userId);
            if (balance < cents) await addCredit(userId, cents - balance, { about: 'For a rental test' });
            else if (balance > cents) await charge(userId, balance - cents, { about: 'For a rental test' });
        };
        const linkIn = (machine) => JSON.parse(machine.body.user_data.match(/<<'MOLLAMA_LINK'\n(.*)\n/)[1]);
        const made = () => [...hs.machines.values()].at(-1);
        const back = (minutes) => new Date(Date.now() - minutes * 60000);
        const aged = (id, minutes) => Rental.collection.updateOne({ _id: new mongoose.Types.ObjectId(String(id)) }, { $set: { createdAt: back(minutes) } });
        // Ends whatever is open, so each test starts with no rental and no machine.
        const clear = async () => {
            Object.assign(hs, { refuseDelete: false, failCreate: null, down: false, credit: 50, canCreate: true });
            for (const rental of await Rental.find({ state: { $ne: 'ended' } })) {
                for (const hold of [`rental:${rental.id}`, ...(rental.extended || []).filter((one) => one.hold).map((one) => one.hold)]) await settle(rental.user, hold, 0, 'Cleared between tests').catch(() => {});
                await Rental.updateOne({ _id: rental._id }, { $set: { state: 'ended', endedAt: new Date() }, $unset: { slot: 1 } });
            }
            await Device.deleteMany({ rental: { $ne: null } });
            hs.machines.clear();
            hs.calls.length = 0;
        };
        const rent = async (who = 'admin', body = { flavor: 'n3-L40x1' }, cents = 2000) => {
            await testStartup.loginAsUser(who);
            await credit(testStartup[who].id, cents);
            return client.post('/api/v1/rentals', body, any);
        };
        const linked = async (rental) => {
            const { deviceId, key } = linkIn(made());
            made().status = 'ACTIVE';
            const app = await workingApp(deviceId, key);
            await expect.poll(async () => (await Rental.findById(rental.id)).state, { timeout: 5000 }).toBe('running');
            return app;
        };

        beforeAll(() => {
            for (const name of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', ...Object.keys(SETTINGS)]) kept[name] = process.env[name];
            process.env.STRIPE_SECRET_KEY ||= 'sk_test_standin';
            process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_standin';
            Object.assign(process.env, SETTINGS);
            setHyperstackFetch(standIn);
        });
        afterAll(async () => {
            await clear();
            setHyperstackFetch(null);
            for (const [name, value] of Object.entries(kept)) {
                if (value === undefined) delete process.env[name];
                else process.env[name] = value;
            }
        });
        beforeEach(clear);

        test('renting is off, and says nothing, until Hyperstack and billing are both set up', async () => {
            await testStartup.loginAsUser('admin');
            const key = process.env.HYPERSTACK_API_KEY;
            delete process.env.HYPERSTACK_API_KEY;
            try {
                expect(rentalsOn()).toBe(false);
                expect((await client.get('/api/v1/rentals/cards')).data).toEqual({ success: true, on: false });
                expect((await client.get('/api/v1/rentals')).data).toEqual({ success: true, on: false, rentals: [] });
                expect((await client.post('/api/v1/rentals', { flavor: 'n3-L40x1' }, any)).status).toBe(404);
                expect(await watchRentals()).toBeNull();
                expect(() => Server.prototype.validateEnvironment.call({})).toThrow(/Rented computers need all of/);
            } finally {
                process.env.HYPERSTACK_API_KEY = key;
            }
            const stripe = process.env.STRIPE_SECRET_KEY;
            delete process.env.STRIPE_SECRET_KEY;
            try {
                expect(rentalsOn()).toBe(false);
            } finally {
                process.env.STRIPE_SECRET_KEY = stripe;
            }
            expect(rentalsOn()).toBe(true);
            expect(() => Server.prototype.validateEnvironment.call({})).not.toThrow();
            expect(hs.calls).toEqual([]);
        });

        // RunPod's stand-in: its catalogue, balance and pods, as its v2 API answers them.
        const rp = { pods: new Map(), calls: [], next: 1, balance: 50, failCreate: null, gpus: [] };
        const runpodStandIn = async (url, options = {}) => {
            const { pathname } = new URL(url);
            const path = pathname.replace('/v2', '');
            const method = options.method || 'GET';
            rp.calls.push({ method, path, auth: options.headers?.Authorization, body: options.body ? JSON.parse(options.body) : null });
            if (path === '/catalog/gpus') return Response.json({ gpus: rp.gpus });
            if (path === '/billing/balance') return Response.json({ balanceAmount: rp.balance, billingMode: 'PREPAID' });
            if (path === '/pods' && method === 'POST') {
                if (rp.failCreate) return Response.json({ title: 'Bad Request', status: 400, detail: rp.failCreate }, { status: 400 });
                const body = JSON.parse(options.body);
                const id = `pod${rp.next++}`;
                rp.pods.set(id, { id, name: body.name, status: 'PROVISIONING', body });
                return Response.json({ id, name: body.name, status: 'PROVISIONING' }, { status: 201 });
            }
            if (path === '/pods') return Response.json({ pods: [...rp.pods.values()].map(({ id, name, status }) => ({ id, name, status })), pagination: { hasNextPage: false, nextCursor: null } });
            const one = path.match(/^\/pods\/([^/]+)$/);
            if (one) {
                const pod = rp.pods.get(one[1]);
                if (!pod) return Response.json({ title: 'Not Found', status: 404, detail: 'resource not found' }, { status: 404 });
                if (method === 'DELETE') {
                    rp.pods.delete(pod.id);
                    return new Response(null, { status: 204 });
                }
                return Response.json({ id: pod.id, name: pod.name, status: pod.status });
            }
            return Response.json({ title: 'Not Found', status: 404 }, { status: 404 });
        };
        const gpu = (id, name, memory, price, availability = 'HIGH') => ({ id, name, memory, secure: true, price: { secure: price }, availability, dataCenters: [{ id: 'US-KS-2', availability }] });
        const withRunpod = async (work) => {
            Object.assign(rp, { failCreate: null, balance: 50 });
            rp.pods.clear();
            rp.calls.length = 0;
            process.env.RUNPOD_API_KEY = 'rp_test_standin';
            setRunpodFetch(runpodStandIn);
            try {
                return await work();
            } finally {
                delete process.env.RUNPOD_API_KEY;
                setRunpodFetch(null);
                await clear();
            }
        };

        test('RunPod comes first, Hyperstack covers what RunPod lacks, and the page never says which', () => withRunpod(async () => {
            rp.gpus = [gpu('NVIDIA L40S', 'L40S', 48, 0.86), gpu('NVIDIA L40', 'L40', 48, 0.69, 'NONE')];
            await testStartup.loginAsUser('user');
            await credit(testStartup.user.id, 2000);
            const listed = (await client.get('/api/v1/rentals/cards')).data;
            const price = Object.fromEntries(listed.cards.map((card) => [card.flavor, card.price]));
            expect(price['l40s-48x1']).toBe(rentalPrice(86));
            // RunPod has no L40 free, so Hyperstack's is offered at Hyperstack's price.
            expect(price['l40-48x1']).toBe(L40_PRICE);
            expect(JSON.stringify(listed)).not.toMatch(/runpod|hyperstack|NVIDIA|n3-/i);
            // Admins and owners see who supplies each card, to check the list.
            await testStartup.loginAsUser('admin');
            const forAdmin = (await client.get('/api/v1/rentals/cards')).data;
            expect(forAdmin.cards.find((card) => card.flavor === 'l40s-48x1').source).toMatch(/^RunPod: NVIDIA L40S/);
            expect(forAdmin.cards.find((card) => card.flavor === 'l40-48x1').source).toMatch(/^Hyperstack: n3-L40x1/);
            await testStartup.loginAsUser('user');

            const started = await client.post('/api/v1/rentals', { flavor: 'l40s-48x1', price: rentalPrice(86) }, any);
            expect(started.status).toBe(201);
            expect(JSON.stringify(started.data)).not.toMatch(/runpod|hyperstack|NVIDIA|pod1/i);
            const rental = await Rental.findById(started.data.rental.id);
            expect([rental.provider, rental.machine.id, rental.card.flavor]).toEqual(['runpod', 'pod1', 'NVIDIA L40S']);
            const sent = rp.calls.find((call) => call.method === 'POST' && call.path === '/pods').body;
            expect(sent).toMatchObject({ cloud: 'SECURE', gpu: { id: 'NVIDIA L40S', count: 1 }, name: rental.machine.name });
            expect(rp.calls.every((call) => call.auth === 'Bearer rp_test_standin')).toBe(true);
            const script = Buffer.from(sent.env.MOLLAMA_START, 'base64').toString();
            expect(script).toContain('ollama serve');
            expect(script).not.toContain('systemctl');
            expect(hs.machines.size).toBe(0);

            // Ending it deletes the pod, and the rental ends once RunPod no longer knows it.
            await client.post(`/api/v1/rentals/${rental.id}/end`, {});
            await watchRentals();
            await watchRentals();
            expect(rp.pods.size).toBe(0);
            expect((await Rental.findById(rental.id)).state).toBe('ended');
        }));

        test('when RunPod cannot start the card after all, Hyperstack does, never at a higher price than shown', () => withRunpod(async () => {
            rp.gpus = [gpu('NVIDIA L40', 'L40', 48, 1.20)];
            rp.failCreate = 'This GPU and data center combination could not be placed.';
            await testStartup.loginAsUser('user');
            await credit(testStartup.user.id, 2000);
            expect((await client.post('/api/v1/rentals', { flavor: 'l40-48x1', price: rentalPrice(50) }, any)).data).toMatchObject({ code: 'PRICE_CHANGED', price: rentalPrice(120) });
            const started = await client.post('/api/v1/rentals', { flavor: 'l40-48x1', price: rentalPrice(120) }, any);
            expect(started.status).toBe(201);
            const rental = await Rental.findById(started.data.rental.id);
            expect(rental.provider).toBe('hyperstack');
            expect(rental.price).toBe(L40_PRICE);
            expect(hs.machines.size).toBe(1);
        }));

        test('one name per kind of card across providers, without mixing up similar cards', () => {
            const key = (gpu, gb, count = 1) => cardKey({ gpu, memoryMb: gb * 1024 * count, count });
            expect(key('RTX-A6000-ada', 48)).toBe('rtx6000ada-48x1');
            expect(key('RTX 6000 Ada', 48)).toBe('rtx6000ada-48x1');
            expect(key('RTX-A6000', 48)).toBe('rtxa6000-48x1');
            expect(key('RTX A6000', 48)).toBe('rtxa6000-48x1');
            expect(key('A100-80G-PCIe', 80)).toBe(key('A100 SXM', 80));
            expect(key('L40S', 48)).not.toBe(key('L40', 48));
            expect(key('L4', 24)).toBe('l4-24x1');
            expect(key('RTX A4000', 16)).toBe('rtxa4000-16x1');
            expect(key('A100-80G-SXM4', 80, 8)).toBe('a100-80x8');
        });

        test('the sweep deletes a RunPod machine that no rental of RunPod\'s knows', () => withRunpod(async () => {
            rp.pods.set('stray', { id: 'stray', name: `${machinePrefix()}${new mongoose.Types.ObjectId()}`, status: 'RUNNING' });
            rp.pods.set('other', { id: 'other', name: 'someone-elses-pod', status: 'RUNNING' });
            await sweepRentals();
            expect([...rp.pods.keys()]).toEqual(['other']);
        }));

        test('tells admins and owners which machine types were left out and why, and nobody else', async () => {
            setHyperstackFetch(standIn);
            await testStartup.loginAsUser('admin');
            const asAdmin = (await client.get('/api/v1/rentals/cards', any)).data;
            expect(asAdmin.left.region).toBe('CANADA-1');
            expect(Array.isArray(asAdmin.left.skipped)).toBe(true);
            expect(asAdmin.left.skipped.every((entry) => entry.why.length > 0)).toBe(true);
            expect(asAdmin.left.priceNames.length).toBeGreaterThan(0);
            await testStartup.loginAsUser('user');
            expect((await client.get('/api/v1/rentals/cards', any)).data.left).toBeUndefined();
        });

        test('tells admins and owners the reason Hyperstack gives when the cards cannot be read, and nobody else', async () => {
            setHyperstackFetch(async () => Response.json({ status: false, message: 'Insufficient permission to access this endpoint', error_reason: 'forbidden' }, { status: 403 }));
            try {
                await testStartup.loginAsUser('admin');
                const asAdmin = await client.get('/api/v1/rentals/cards', any);
                expect(asAdmin.status).toBe(502);
                expect(asAdmin.data).toMatchObject({ code: 'PROVIDER_DOWN', detail: 'Insufficient permission to access this endpoint' });
                await testStartup.loginAsUser('user');
                const asUser = await client.get('/api/v1/rentals/cards', any);
                expect(asUser.data.code).toBe('PROVIDER_DOWN');
                expect(asUser.data.detail).toBeUndefined();
            } finally {
                setHyperstackFetch(standIn);
            }
        });

        test('renting is App Base\'s RENT_COMPUTERS right, held by admins and owners: nobody else is shown it or may start one, and test money is then safe', async () => {
            const was = { NODE_ENV: process.env.NODE_ENV, ADMIN_ONLY: process.env.ADMIN_ONLY };
            const put = (values) => Object.entries(values).forEach(([name, value]) => (value === undefined ? delete process.env[name] : (process.env[name] = value)));
            closeRenting();
            expect([ROLES.OWNER, ROLES.ADMIN, ROLES.SUPER_CREATOR, ROLES.CREATOR, ROLES.USER].map((role) => hasRight([role], RIGHTS.RENT_COMPUTERS))).toEqual([true, true, false, false, false]);
            try {
                // Outside the suite, with test money and no ADMIN_ONLY, renting is still safe, since only admins may rent.
                put({ NODE_ENV: 'development', ADMIN_ONLY: undefined });
                expect(rentalsSafeHere()).toBe(true);
                put(was);
                await testStartup.loginAsUser('user');
                expect((await client.get('/api/v1/rentals/cards')).data).toEqual({ success: true, on: false });
                expect((await client.get('/api/v1/rentals')).data).toEqual({ success: true, on: false, rentals: [] });
                const refused = await client.post('/api/v1/rentals', { flavor: 'n3-L40x1' }, any);
                expect([refused.status, refused.data.code]).toEqual([404, 'RENTALS_OFF']);
                await testStartup.loginAsUser('admin');
                expect((await client.get('/api/v1/rentals/cards')).data.on).toBe(true);
            } finally {
                put(was);
                openRenting();
            }
            expect(hs.calls.filter((call) => call.method !== 'GET')).toEqual([]);
        });

        test('with test money, renting is on only where ADMIN_ONLY keeps the public out', async () => {
            const was = { NODE_ENV: process.env.NODE_ENV, ADMIN_ONLY: process.env.ADMIN_ONLY, STRIPE_SECRET_KEY: process.env.STRIPE_SECRET_KEY };
            const put = (values) => Object.entries(values).forEach(([name, value]) => (value === undefined ? delete process.env[name] : (process.env[name] = value)));
            try {
                // Ordinary users hold the right in these tests, so test money is unsafe outside the suite without ADMIN_ONLY.
                put({ NODE_ENV: 'development', ADMIN_ONLY: undefined });
                expect(rentalsSafeHere()).toBe(false);
                expect(rentalsOn()).toBe(false);
                await testStartup.loginAsUser('admin');
                expect((await client.get('/api/v1/rentals/cards')).data).toEqual({ success: true, on: false });
                expect((await client.post('/api/v1/rentals', { flavor: 'n3-L40x1' }, any)).status).toBe(404);

                put({ ADMIN_ONLY: 'true' });
                expect(rentalsOn()).toBe(true);

                put({ ADMIN_ONLY: undefined, STRIPE_SECRET_KEY: 'rk_live_standin' });
                expect(rentalsSafeHere()).toBe(true);
            } finally {
                put(was);
            }
            expect(rentalsOn()).toBe(true);
            expect(hs.calls).toEqual([]);
        });

        test('the cards are the ones in stock where Mollama\'s machines live, at Hyperstack\'s price plus the markup', async () => {
            await testStartup.loginAsUser('admin');
            await credit(testStartup.admin.id, 2000);
            const response = await client.get('/api/v1/rentals/cards');
            expect(response.data).toMatchObject({ on: true, balance: 2000, rules: { limit: 1000, hours: 2, idleMinutes: 30, atOnce: 4, longestHours: 24 } });
            // Spot machines in stock are offered too, marked as such.
            // Cards are named by kind, never by a provider's own name for them.
            expect(response.data.cards.map((card) => card.flavor)).toEqual(['l40-48x1', 'l40-48x1-spot', 'h100-80x1']);
            // $1.00 and a public address at $0.00672, plus 30%, rounded up to a cent.
            expect(response.data.cards[0]).toMatchObject({ name: 'L40', memoryMb: 48 * 1024, price: L40_PRICE, spot: false });
            expect(response.data.cards[1]).toMatchObject({ spot: true });
            expect(response.data.cards[2]).toMatchObject({ memoryMb: 80 * 1024, price: rentalPrice(250.672) });
            // The rest are listed greyed out with the reason they cannot be rented here.
            const why = Object.fromEntries(response.data.unavailable.map((card) => [card.flavor, card.why]));
            expect(why['l40-48x2']).toBe('Out of stock right now');
            expect(why['a100-80x1']).toBe('Out of stock right now');
            expect(JSON.stringify(response.data)).not.toMatch(/cost|hs_test_standin/);
            expect(hs.calls.every((call) => call.key === SETTINGS.HYPERSTACK_API_KEY)).toBe(true);
        });

        test('no credit, no machine; and the limit must cover one hour', async () => {
            const none = await rent('admin', { flavor: 'n3-L40x1' }, 500);
            expect(none.status).toBe(402);
            expect(none.data).toMatchObject({ code: 'NOT_ENOUGH_CREDIT', balance: 500, limit: 1000 });
            const small = await rent('admin', { flavor: 'n3-L40x1', limit: 130 }, 2000);
            expect(small.status).toBe(400);
            expect(small.data).toMatchObject({ code: 'LIMIT_TOO_SMALL', least: L40_PRICE });
            expect((await rent('admin', { flavor: 'n3-A100x1' })).data.code).toBe('CARD_GONE');
            expect((await rent('admin', { flavor: 'n3-L40x2' })).data.code).toBe('CARD_GONE');
            expect((await client.post('/api/v1/rentals', {}, any)).status).toBe(400);
            expect(hs.machines.size).toBe(0);
            expect(await Rental.countDocuments({ state: { $ne: 'ended' } })).toBe(0);
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 2000, held: 0 });
        });

        test('renting sets the whole limit aside and starts a machine that holds only its own link', async () => {
            const response = await rent();
            expect(response.status).toBe(201);
            expect(response.data.rental).toMatchObject({ state: 'starting', price: L40_PRICE, limit: 1000, minutes: 120, idleMinutes: 30, spent: 0, card: { name: 'L40' } });
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 1000, held: 1000 });

            const machine = made();
            expect(machine.name).toBe(`mollama-test-${response.data.rental.id}`);
            expect(machine.body).toMatchObject({ flavor_name: 'n3-L40x1', environment_name: 'mollama-test', key_name: 'mollama-key', count: 1, labels: ['mollama', 'mollama-test'] });
            expect(machine.body.security_rules).toBeUndefined();
            const script = machine.body.user_data;
            expect(Buffer.from(script).toString('base64').length).toBeLessThan(65535);
            expect(linkIn(machine)).toEqual({ socket: 'wss://server.mollama.test/devices', deviceId: response.data.rental.device, key: expect.stringMatching(/^[0-9a-f]{64}$/) });
            expect(script).toContain('sha256sum -c');
            expect(script).toContain('answerRequest');
            expect(script).not.toMatch(/hs_test_standin|sk_test|whsec|MONGODB|TOKEN_SECRET/);

            const device = await Device.findById(response.data.rental.device).select('+keyHash');
            expect(device.toObject()).toMatchObject({ kind: 'companion', name: 'Rented L40' });
            expect(String(device.registeredBy)).toBe(testStartup.admin.id);
            expect(device.keyHash).not.toBe(linkIn(machine).key);
            const listed = (await client.get('/api/v1/devices')).data.devices.find((one) => one.id === device.id);
            expect(listed).toMatchObject({ online: false, rental: response.data.rental.id });
        });

        test('no more machines at once than the rule allows, also when asked for twice at the same moment', async () => {
            const usual = RENTAL_RULES.atOnce;
            RENTAL_RULES.atOnce = 1;
            try {
                await credit(testStartup.admin.id, 5000);
                await testStartup.loginAsUser('admin');
                const both = await Promise.all([client.post('/api/v1/rentals', { flavor: 'n3-L40x1' }, any), client.post('/api/v1/rentals', { flavor: 'n3-L40x1' }, any)]);
                expect(both.map((response) => response.status).sort()).toEqual([201, 409]);
                const third = await client.post('/api/v1/rentals', { flavor: 'n3-H100x1' }, any);
                expect(third.status).toBe(409);
                expect(third.data).toMatchObject({ code: 'ALREADY_RENTING', message: 'You already have a rented computer. End it before renting another.' });
                expect(hs.machines.size).toBe(1);
                expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 4000, held: 1000 });
            } finally {
                RENTAL_RULES.atOnce = usual;
            }
        });

        test('several machines at once up to the rule, each with its own limit set aside', async () => {
            const usual = RENTAL_RULES.atOnce;
            RENTAL_RULES.atOnce = 2;
            try {
                await credit(testStartup.admin.id, 5000);
                await testStartup.loginAsUser('admin');
                const both = await Promise.all([client.post('/api/v1/rentals', { flavor: 'n3-L40x1' }, any), client.post('/api/v1/rentals', { flavor: 'n3-L40x1' }, any)]);
                expect(both.map((response) => response.status)).toEqual([201, 201]);
                const third = await client.post('/api/v1/rentals', { flavor: 'n3-L40x1' }, any);
                expect(third.data).toMatchObject({ code: 'ALREADY_RENTING', message: 'You already have 2 rented computers, the most at once. End one before renting another.' });
                expect(hs.machines.size).toBe(2);
                expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 3000, held: 2000 });
                expect((await client.get('/api/v1/rentals')).data.rentals.filter((rental) => rental.state !== 'ended')).toHaveLength(2);
            } finally {
                RENTAL_RULES.atOnce = usual;
            }
        });

        test('a rental can be extended: the limit rises only when it would not cover the longer time, and every hold is settled at the end', async () => {
            const { rental } = (await rent()).data;
            await linked(rental);
            expect(rental.moreHours).toBe(12);
            // An hour more is still inside the $10 limit, so nothing more is set aside.
            const hour = await client.post(`/api/v1/rentals/${rental.id}/extend`, { hours: 1 }, any);
            expect(hour.status).toBe(200);
            expect(hour.data.rental).toMatchObject({ minutes: 180, limit: 1000, moreHours: 12 });
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 1000, held: 1000 });
            // Ten hours more would pass it: the difference is set aside as a hold of its own.
            const extra = Math.ceil(780 * L40_PRICE / 60) - 1000;
            const ten = await client.post(`/api/v1/rentals/${rental.id}/extend`, { hours: 10 }, any);
            expect(ten.data.rental).toMatchObject({ minutes: 780, limit: 1000 + extra, moreHours: 11 });
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 1000 - extra, held: 1000 + extra });
            // Never past the longest a rental may run, and never more hours at once than the form offers.
            expect((await client.post(`/api/v1/rentals/${rental.id}/extend`, { hours: 12 }, any)).data.code).toBe('TOO_LONG');
            expect((await client.post(`/api/v1/rentals/${rental.id}/extend`, { hours: 13 }, any)).status).toBe(400);
            // Not enough credit for the next step up: refused, nothing set aside.
            await charge(testStartup.admin.id, 1000 - extra, { about: 'For a rental test' });
            expect((await client.post(`/api/v1/rentals/${rental.id}/extend`, { hours: 8 }, any)).data.code).toBe('NOT_ENOUGH_CREDIT');
            await addCredit(testStartup.admin.id, 1000 - extra, { about: 'For a rental test' });

            await Rental.updateOne({ _id: rental.id }, { readyAt: back(65) });
            expect((await client.post(`/api/v1/rentals/${rental.id}/end`, {}, any)).status).toBe(200);
            await watchRentals();
            const ended = await Rental.findById(rental.id);
            expect(ended.state).toBe('ended');
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 2000 - ended.spent, held: 0 });
            expect((await client.post(`/api/v1/rentals/${rental.id}/extend`, { hours: 1 }, any)).data.code).toBe('RENTAL_ENDING');
        });

        test('models chosen when renting must fit its disk, and are queued onto it as soon as it links', async () => {
            const tooMuch = await rent('admin', { flavor: 'n3-L40x1', models: ['llama3.3:70b', 'qwen2.5-coder:32b', 'gemma3:27b', 'qwen3:30b'] });
            expect(tooMuch.data).toMatchObject({ code: 'MODELS_TOO_LARGE', totalMb: 99000, roomMb: Math.floor(100 * 1024 * 0.85) });
            expect(hs.machines.size).toBe(0);

            const chosen = ['phi4:14b', 'qwen2.5:14b'];
            const { rental } = (await rent('admin', { flavor: 'n3-L40x1', models: chosen })).data;
            expect(rental.models).toEqual(chosen);
            expect(await Download.countDocuments({ device: rental.device })).toBe(0);
            await linked(rental);
            try {
                await expect.poll(async () => (await Download.find({ device: rental.device })).map((job) => job.model).sort(), { timeout: 5000 }).toEqual([...chosen].sort());
                // Waiting downloads count as use, so a rental is not ended as idle while its models are still to come.
                await Rental.updateOne({ _id: rental.id }, { activeAt: back(31) });
                await Download.updateMany({ device: rental.device }, { status: 'queued' });
                await watchRentals({ alone: true });
                expect((await Rental.findById(rental.id)).state).toBe('running');
            } finally {
                for (const job of await Download.find({ device: rental.device })) await downloads.stop(job.id, 'cancel');
                await downloads.idle();
                await Download.deleteMany({ device: rental.device });
            }
        });

        test('a rented computer is its person\'s alone, and is never part of a pool', async () => {
            const { rental } = (await rent()).data;
            await linked(rental);
            expect((await client.put(`/api/v1/devices/${rental.device}/pool`, { role: 'lend' })).data.code).toBe('RENTED_NOT_POOLED');
            expect((await client.put(`/api/v1/devices/${rental.device}/pool`, { role: 'main' })).status).toBe(400);
            const pools = (await client.get('/api/v1/devices/pools')).data;
            // It stands in the drawing apart, with why it cannot pool, and is in no group, check or warning.
            expect(pools.computers.find((one) => one.id === rental.device)).toMatchObject({ reason: 'rented', form: 'server', role: 'off', message: expect.stringMatching(/^A rented computer runs models on its own and cannot pool with your computers/) });
            expect(JSON.stringify(pools.networks)).not.toContain(rental.device);
            expect(JSON.stringify(pools.scene.issues)).not.toContain(rental.device);

            await testStartup.loginAsUser('creator');
            expect((await client.get('/api/v1/rentals')).data.rentals).toEqual([]);
            expect((await client.get('/api/v1/devices')).data.devices.some((one) => one.id === rental.device)).toBe(false);
            expect((await client.get(`/api/v1/devices/${rental.device}`)).status).toBe(404);
            expect((await client.post(`/api/v1/rentals/${rental.id}/end`, {}, any)).status).toBe(404);
            expect((await Rental.findById(rental.id)).state).toBe('running');
        });

        test('the machine becomes one of the person\'s computers when its program connects, and the person is told', async () => {
            const { rental } = (await rent()).data;
            expect((await watchRentals()).ended).toBe(0);
            expect((await Rental.findById(rental.id)).readyAt).toBeNull();
            await linked(rental);
            const now = await Rental.findById(rental.id);
            expect(now.readyAt).toBeInstanceOf(Date);
            expect(now.linkedAt).toBeInstanceOf(Date);
            const device = (await client.get(`/api/v1/devices/${rental.device}`)).data.device;
            expect(device).toMatchObject({ online: true, rental: rental.id, ollama: { available: true } });
            await expect.poll(async () => (await client.get('/api/v1/notifications')).data.notifications.some((entry) => entry.type === 'rental:ready'), { timeout: 5000 }).toBe(true);
        });

        test('the machine\'s own program links, reports its hardware and passes requests to its Ollama', async () => {
            const { rental } = (await rent()).data;
            made().status = 'ACTIVE';
            const asked = [];
            const ollama = http.createServer((req, res) => {
                asked.push(`${req.method} ${req.url}`);
                res.setHeader('content-type', 'application/json');
                if (req.url === '/api/version') return res.end(JSON.stringify({ version: '0.99.0' }));
                if (req.url === '/api/tags') return res.end(JSON.stringify(TAGS));
                if (req.url === '/api/ps') return res.end(JSON.stringify({ models: [] }));
                res.statusCode = 404;
                return res.end('{"error":"not found"}');
            });
            await new Promise((resolve) => ollama.listen(0, '127.0.0.1', resolve));
            const linkFile = path.join(os.tmpdir(), `mollama-link-${rental.id}.json`);
            fs.writeFileSync(linkFile, JSON.stringify({ ...linkIn(made()), socket: `ws://localhost:${testStartup.port}/devices` }));
            const program = spawn(process.execPath, [fileURLToPath(new URL('../../server/templates/rented.computer.js', import.meta.url))], {
                env: { ...process.env, MOLLAMA_LINK: linkFile, OLLAMA_HOST: `http://127.0.0.1:${ollama.address().port}` }, stdio: 'ignore'
            });
            try {
                await expect.poll(async () => (await Rental.findById(rental.id)).state, { timeout: 15000 }).toBe('running');
                await expect.poll(async () => (await Device.findById(rental.device)).hardware?.cpuThreads, { timeout: 10000 }).toBeGreaterThan(0);
                const device = (await client.get(`/api/v1/devices/${rental.device}`)).data.device;
                expect(device).toMatchObject({ online: true, ollama: { available: true, version: '0.99.0' } });
                expect((await Device.findById(rental.device)).hardware.network).toBeUndefined();
                const models = await client.client.get('/api/v1/models', through(rental.device));
                expect(models.data.models.map((model) => model.name)).toContain('tiny:1b');
                expect(asked).toContain('GET /api/tags');

                // Ended: the server lets the computer go and its program stops by itself.
                const gone = new Promise((resolve) => program.once('exit', resolve));
                await client.post(`/api/v1/rentals/${rental.id}/end`, {});
                await watchRentals();
                expect(await gone).toBe(0);
            } finally {
                program.kill();
                ollama.close();
                fs.rmSync(linkFile, { force: true });
            }
        }, 60000);

        test('ending it charges the minutes used, gives the rest back, and shows it ended only once the machine is gone', async () => {
            const { rental } = (await rent()).data;
            await linked(rental);
            await Rental.updateOne({ _id: rental.id }, { readyAt: back(10.5) });
            expect(rentalSpent(await Rental.findById(rental.id))).toBe(Math.ceil(11 * L40_PRICE / 60));

            const ending = await client.post(`/api/v1/rentals/${rental.id}/end`, {});
            expect(ending.data.rental).toMatchObject({ state: 'ending', reason: 'asked', spent: 25 });
            expect(made().status).toBe('DELETING');
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 1000, held: 1000 });
            expect(await Device.exists({ _id: rental.device })).toBeTruthy();

            expect(await watchRentals()).toMatchObject({ seen: 1, ended: 1 });
            const ended = (await client.get('/api/v1/rentals')).data.rentals[0];
            expect(ended).toMatchObject({ id: rental.id, state: 'ended', reason: 'asked', spent: 25, why: 'you ended it' });
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 1975, held: 0 });
            expect(hs.machines.size).toBe(0);
            expect(await Device.exists({ _id: rental.device })).toBeNull();
            const line = (await client.get('/api/v1/billing/lines?limit=1')).data.lines[0];
            expect(line).toMatchObject({ kind: 'charge', change: -25, balance: 1975, heldTotal: 0 });

            // Ending again, or another pass, changes nothing.
            await client.post(`/api/v1/rentals/${rental.id}/end`, {});
            await watchRentals();
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 1975, held: 0 });
        });

        test('removing the rented computer from the Devices page ends the rental too', async () => {
            const { rental } = (await rent()).data;
            await linked(rental);
            expect((await client.delete(`/api/v1/devices/${rental.device}`)).status).toBe(200);
            expect((await Rental.findById(rental.id)).toObject()).toMatchObject({ state: 'ending', reason: 'asked' });
            expect(made().status).toBe('DELETING');
            await watchRentals();
            expect((await Rental.findById(rental.id)).state).toBe('ended');
            expect((await balanceOf(testStartup.admin.id)).held).toBe(0);
        });

        test('it ends at its time limit, at its spending limit, and after half an hour with nothing running', async () => {
            const ends = [
                [{ flavor: 'n3-L40x1', hours: 1 }, { readyAt: back(60.5) }, 'time', Math.ceil(61 * L40_PRICE / 60)],
                [{ flavor: 'n3-L40x1', hours: 12, limit: 200 }, { readyAt: back(95) }, 'limit', 200],
                [{ flavor: 'n3-L40x1' }, { readyAt: back(39.5), activeAt: back(31) }, 'idle', Math.ceil(40 * L40_PRICE / 60)]
            ];
            for (const [body, clock, reason, spent] of ends) {
                await clear();
                const { rental } = (await rent('admin', body)).data;
                await linked(rental);
                expect((await watchRentals()).ended).toBe(0);
                await Rental.updateOne({ _id: rental.id }, clock);
                await watchRentals();
                expect((await Rental.findById(rental.id)).toObject()).toMatchObject({ state: 'ending', reason, spent });
                expect(made().status).toBe('DELETING');
                await watchRentals();
                expect((await Rental.findById(rental.id)).state).toBe('ended');
                expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 2000 - spent, held: 0 });
            }
        });

        test('something running keeps it from being ended as idle, and a warning comes five minutes before any end', async () => {
            const { rental } = (await rent()).data;
            await linked(rental);
            await Rental.updateOne({ _id: rental.id }, { readyAt: back(50), activeAt: back(45) });
            await Download.create({ model: 'tiny:1b', status: 'downloading', requestedBy: testStartup.admin.id, device: rental.device });
            await watchRentals();
            const busy = await Rental.findById(rental.id);
            expect(busy.state).toBe('running');
            expect(Date.now() - busy.activeAt).toBeLessThan(5000);
            await Download.deleteMany({ device: rental.device });

            await Rental.updateOne({ _id: rental.id }, { activeAt: back(26) });
            await watchRentals();
            expect((await Rental.findById(rental.id)).warned).toEqual(['idle']);
            await watchRentals();
            await Rental.updateOne({ _id: rental.id }, { readyAt: back(116), activeAt: new Date() });
            await watchRentals();
            expect((await Rental.findById(rental.id)).toObject()).toMatchObject({ state: 'running', warned: ['idle', 'time'] });
            await expect.poll(async () => (await client.get('/api/v1/notifications')).data.notifications.filter((entry) => entry.type === 'rental:ending').length, { timeout: 5000 }).toBe(2);
        });

        test('a reply being written when the limit is reached ends with a plain reason, and the machine is deleted', async () => {
            const { rental } = (await rent()).data;
            const line = (value) => Buffer.from(`${JSON.stringify(value)}\n`).toString('base64');
            let asked = null;
            const holdChat = (message, app) => {
                asked = message.id;
                app.ws.send(JSON.stringify({ id: asked, n: 1, type: 'head', status: 200, headers: { 'content-type': 'application/x-ndjson' } }));
                app.ws.send(JSON.stringify({ id: asked, n: 2, type: 'chunk', data: line({ model: 'tiny:1b', message: { role: 'assistant', content: 'Half an ' }, done: false }) }));
            };
            const { deviceId, key } = linkIn(made());
            made().status = 'ACTIVE';
            const app = await workingApp(deviceId, key, { holdChat });
            await expect.poll(async () => (await Rental.findById(rental.id)).state, { timeout: 5000 }).toBe('running');
            const chat = (await client.post('/api/v1/chats', { device: rental.device, model: 'tiny:1b' })).data.chat;
            const pending = client.post(`/api/v1/chats/${chat.id}/messages`, { content: 'count' }, { responseType: 'text', transformResponse: [(data) => data] });
            await expect.poll(() => asked, { timeout: 10000 }).not.toBeNull();

            await Rental.updateOne({ _id: rental.id }, { readyAt: back(600) });
            await watchRentals();
            const events = String((await pending).data).split('\n').filter(Boolean).map((one) => JSON.parse(one));
            const last = events.at(-1);
            expect(last).toMatchObject({ type: 'error', code: 'RENTAL_ENDED', detail: 'It ended because it reached its spending limit.', reply: { content: 'Half an ' } });
            expect(last.message).toMatch(/rented computer was ended/);
            expect(app.cancelled).toContain(asked);
            expect((await Rental.findById(rental.id)).toObject()).toMatchObject({ state: 'ending', reason: 'limit', spent: 1000 });
            expect(made().status).toBe('DELETING');
            await watchRentals();
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 1000, held: 0 });
        });

        test('when Hyperstack refuses the delete, the rental is not shown as ended and the delete is tried again', async () => {
            const { rental } = (await rent()).data;
            await linked(rental);
            await Rental.updateOne({ _id: rental.id }, { readyAt: back(29.5) });
            hs.refuseDelete = true;
            await client.post(`/api/v1/rentals/${rental.id}/end`, {});
            for (let pass = 0; pass < 3; pass += 1) expect((await watchRentals()).ended).toBe(0);
            const stuck = await Rental.findById(rental.id);
            expect(stuck).toMatchObject({ state: 'ending', spent: Math.ceil(30 * L40_PRICE / 60) });
            expect(stuck.deleteTries).toBe(4);
            expect(made().status).toBe('ACTIVE');
            expect((await balanceOf(testStartup.admin.id)).held).toBe(1000);
            expect((await client.get('/api/v1/rentals')).data.rentals[0].state).toBe('ending');
            expect(hs.calls.filter((call) => call.method === 'DELETE')).toHaveLength(4);

            // The charge was fixed when the end was asked for, however long Hyperstack then takes.
            await Rental.updateOne({ _id: rental.id }, { endingAt: back(50) });
            hs.down = true;
            expect((await watchRentals()).ended).toBe(0);
            hs.down = false;
            hs.refuseDelete = false;
            await watchRentals();
            expect((await watchRentals()).ended).toBe(1);
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 2000 - Math.ceil(30 * L40_PRICE / 60), held: 0 });
        });

        test('a machine that never becomes usable is ended after twenty minutes and costs its person nothing', async () => {
            const { rental } = (await rent()).data;
            made().status = 'ACTIVE';
            await watchRentals();
            expect((await Rental.findById(rental.id)).readyAt).toBeInstanceOf(Date);
            await aged(rental.id, 21);
            await Rental.updateOne({ _id: rental.id }, { readyAt: back(19) });
            await watchRentals();
            expect((await Rental.findById(rental.id)).toObject()).toMatchObject({ state: 'ending', reason: 'failed', spent: 0 });
            await watchRentals();
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 2000, held: 0 });
            expect(hs.machines.size).toBe(0);
        });

        test('a machine that Hyperstack could not start, or that stopped there, is ended and nothing is lost', async () => {
            hs.failCreate = 'Not enough capacity for this flavor.';
            const refused = await rent();
            expect(refused.status).toBe(502);
            expect(refused.data.code).toBe('RENT_FAILED');
            const failed = await Rental.findOne({ user: testStartup.admin.id }).sort({ createdAt: -1 });
            expect(failed).toMatchObject({ state: 'ending', reason: 'failed', spent: 0 });
            // Nothing comes back until it is sure no machine was made: a start may land after its answer was lost.
            expect((await balanceOf(testStartup.admin.id)).held).toBe(1000);
            await aged(failed._id, 4);
            await watchRentals();
            expect((await Rental.findById(failed._id)).state).toBe('ended');
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 2000, held: 0 });
            expect(await Device.exists({ rental: failed._id })).toBeNull();

            hs.failCreate = null;
            const { rental } = (await rent()).data;
            await linked(rental);
            await Rental.updateOne({ _id: rental.id }, { readyAt: back(11.5) });
            hs.machines.delete(made().id);
            await watchRentals();
            expect((await Rental.findById(rental.id)).toObject()).toMatchObject({ state: 'ended', reason: 'gone', spent: Math.ceil(12 * L40_PRICE / 60) });
        });

        test('the limits hold on this server\'s own clock while Hyperstack cannot be asked', async () => {
            const { rental } = (await rent('admin', { flavor: 'n3-L40x1', hours: 1 })).data;
            await linked(rental);
            await Rental.updateOne({ _id: rental.id }, { readyAt: back(70) });
            hs.down = true;
            await watchRentals();
            expect((await Rental.findById(rental.id)).toObject()).toMatchObject({ state: 'ending', reason: 'time' });
            expect((await balanceOf(testStartup.admin.id)).held).toBe(1000);
            hs.down = false;
            await watchRentals();
            await watchRentals();
            expect((await Rental.findById(rental.id)).state).toBe('ended');
            expect(hs.machines.size).toBe(0);
        });

        test('with the server off, the separate check still ends a machine on time and gives the credit back', async () => {
            const { rental } = (await rent('admin', { flavor: 'n3-L40x1', hours: 1 })).data;
            const app = await linked(rental);
            app.ws.close();
            await app.closed;
            // Nothing refreshes the rental while the server is down; the check works from what was written down.
            await Rental.updateOne({ _id: rental.id }, { readyAt: back(19.5), activeAt: back(20) });
            expect(await watchRentals({ alone: true })).toMatchObject({ seen: 1, ended: 0 });
            await Rental.updateOne({ _id: rental.id }, { activeAt: back(31) });
            await watchRentals({ alone: true });
            expect((await Rental.findById(rental.id)).toObject()).toMatchObject({ state: 'ending', reason: 'idle' });
            expect((await watchRentals({ alone: true })).ended).toBe(1);
            expect(hs.machines.size).toBe(0);
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 2000 - Math.ceil(20 * L40_PRICE / 60), held: 0 });

            await clear();
            const never = (await rent()).data.rental;
            await aged(never.id, 25);
            await watchRentals({ alone: true });
            await watchRentals({ alone: true });
            expect((await Rental.findById(never.id)).toObject()).toMatchObject({ state: 'ended', reason: 'failed', spent: 0 });
        });

        test('the sweep deletes a machine with Mollama\'s mark that no rental knows, and leaves every other machine alone', async () => {
            const { rental } = (await rent()).data;
            const known = made();
            const add = (id, name, status = 'ACTIVE') => hs.machines.set(id, { id, name, status, created_at: new Date().toISOString() });
            add(9001, `mollama-test-${new mongoose.Types.ObjectId()}`);
            add(9002, 'mollama-test-by-hand');
            add(9003, `mollama-staging-${new mongoose.Types.ObjectId()}`);
            add(9004, 'somebody-elses-machine');
            add(9005, `mollama-test-${new mongoose.Types.ObjectId()}`, 'DELETING');
            const old = await Rental.create({ user: testStartup.admin.id, price: 131, cost: 100, limit: 1000, minutes: 120, idleMinutes: 30, state: 'ended', card: { flavor: 'n3-L40x1', gpu: 'L40' }, machine: { name: 'pending' } });
            add(9006, `mollama-test-${old.id}`);

            expect(await sweepRentals()).toBe(3);
            expect(hs.machines.get(9001).status).toBe('DELETING');
            expect(hs.machines.get(9002).status).toBe('DELETING');
            expect(hs.machines.get(9006).status).toBe('DELETING');
            expect(hs.machines.get(9003).status).toBe('ACTIVE');
            expect(hs.machines.get(9004).status).toBe('ACTIVE');
            expect(known.status).toBe('CREATING');
            expect(hs.calls.filter((call) => call.method === 'DELETE').map((call) => call.path).sort()).toEqual(['/core/virtual-machines/9001', '/core/virtual-machines/9002', '/core/virtual-machines/9006']);

            // A machine whose start was never answered is found by its name and taken into its rental.
            await Rental.updateOne({ _id: rental.id }, { 'machine.id': null });
            await sweepRentals();
            expect((await Rental.findById(rental.id)).machine.id).toBe(known.id);
        });

        test('a rental is refused while Mollama\'s own balance at Hyperstack cannot cover it, and the owner is told', async () => {
            // Two hours of an L40 cost Mollama about $2.01, and $2 is always kept spare.
            hs.credit = 4;
            const low = await rent();
            expect(low.status).toBe(503);
            expect(low.data.code).toBe('RENTALS_PAUSED');
            expect(hs.machines.size).toBe(0);
            expect(await balanceOf(testStartup.admin.id)).toEqual({ balance: 2000, held: 0 });

            hs.credit = 50;
            hs.canCreate = false;
            expect((await rent()).status).toBe(503);
            hs.canCreate = true;

            // What an open rental may still cost is counted before another person's is allowed.
            hs.credit = 6;
            expect((await rent()).status).toBe(201);
            expect((await rent('creator')).status).toBe(503);
            hs.credit = 6.3;
            expect((await rent('creator')).status).toBe(201);

            await testStartup.loginAsUser('owner');
            await expect.poll(async () => (await client.get('/api/v1/notifications')).data.notifications.some((entry) => entry.type === 'rental:funds'), { timeout: 5000 }).toBe(true);
        });

        test('what customers used is compared with Hyperstack\'s bill, for administrators only', async () => {
            const day = new Date(Date.now() - 24 * 60 * 60000).toISOString().slice(0, 10);
            const noon = new Date(`${day}T12:00:00Z`);
            const base = { user: testStartup.admin.id, price: 131, cost: 100.672, limit: 1000, minutes: 120, idleMinutes: 30, state: 'ended', card: { flavor: 'n3-L40x1', gpu: 'L40' } };
            await Rental.deleteMany({});
            await Rental.create({ ...base, machine: { id: 8101, name: 'mollama-test-a' }, readyAt: noon, linkedAt: noon, endedAt: new Date(noon.getTime() + 60 * 60000), spent: 131 });
            await Rental.create({ ...base, machine: { id: 8102, name: 'mollama-test-b' }, readyAt: new Date(noon.getTime() - 30 * 60000), linkedAt: noon, endedAt: new Date(noon.getTime() + 30 * 60000), spent: 131 });
            hs.bills.set(8101, 1.01);
            hs.bills.set(8102, 1.0);
            expect(await compareRentals(day)).toMatchObject({ day, rentals: 2, expected: 201, billed: 201, charged: 262, unknown: 0, difference: 0, matches: true });

            hs.bills.set(8102, 9.5);
            expect(await compareRentals(day)).toMatchObject({ billed: 1051, difference: 850, matches: false });
            hs.bills.delete(8102);
            expect(await compareRentals(day)).toMatchObject({ unknown: 1, matches: false });

            await testStartup.loginAsUser('admin');
            expect((await client.get(`/api/v1/rentals/compare?day=${day}`)).data).toMatchObject({ success: true, day, rentals: 2 });
            expect((await client.get('/api/v1/rentals/compare?day=yesterday')).status).toBe(400);
            await testStartup.loginAsUser('creator');
            expect((await client.get(`/api/v1/rentals/compare?day=${day}`)).status).toBe(403);
            await Rental.deleteMany({ 'machine.id': { $in: [8101, 8102] } });
        });
    });
});

describe('Tool servers', () => {
    const any = { validateStatus: () => true };
    const api = '/api/v1/tools/servers';
    const TOOLS = [
        { name: 'find_page', title: 'Find a page', description: 'Finds a page by words in it', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: { words: { type: 'string' } } } },
        { name: 'write_page', description: 'Writes a page', inputSchema: { type: 'object' } }
    ];
    const hardware = { hostname: 'toolbox', platform: 'darwin', cpu: 'Test CPU', cpuThreads: 8, memoryMb: 16384, gpus: [], gpuMemoryMb: 0, diskFreeMb: 50000, diskTotalMb: 100000 };
    const calls = [];
    const open = [];
    let finished = [];

    // Stands in for the tool-server library: what an address does is read from its host name.
    const connector = async (address, options) => {
        const host = new URL(address).hostname;
        calls.push({ host, headers: options.requestInit?.headers || null, keeper: Boolean(options.authProvider) });
        if (host === 'down.example') throw new Error('connect failed');
        if (host === 'crowded.example') throw Object.assign(new Error('slow down'), { status: 429 });
        if (host === 'inside.example') throw new OllamaError('REMOTE_BLOCKED');
        if (host === 'keyed.example' && options.requestInit?.headers?.Authorization !== 'Bearer good-key') throw Object.assign(new Error('no'), { status: 401 });
        if (host === 'account.example' && !(await options.authProvider?.tokens())) {
            await options.authProvider?.redirectToAuthorization(new URL(`https://account.example/authorize?state=${await options.authProvider.state?.()}`));
            throw new ToolSignInError('sign in');
        }
        if (host === 'odd.example') return { listTools: async () => ({ tools: [{ name: 'fine', title: { en: 'Not text' }, description: 42, inputSchema: { type: 'object', big: 'x'.repeat(30000) } }, { title: 'No name' }, null, { name: 'listed', inputSchema: ['not', 'an', 'object'] }] }), close: async () => {} };
        return { listTools: async () => ({ tools: host === 'bare.example' ? [] : TOOLS }), close: async () => {} };
    };
    const finisher = async (address, keeper, params) => {
        finished.push(Object.fromEntries(params));
        if (params.get('code') !== 'good-code') throw new Error('bad code');
        await keeper.saveTokens({ access_token: 'secret-access-token', token_type: 'Bearer' });
    };
    const add = (body) => client.post(api, { kind: 'remote', ...body }, any);
    const signOut = () => {
        client.clearCookies();
        client.authenticatedAs = null;
    };

    beforeAll(async () => {
        setToolConnector(connector, finisher);
    });
    afterAll(async () => {
        setToolConnector();
        for (const ws of open) ws.close();
        await ToolServer.deleteMany({});
    });
    beforeEach(async () => {
        calls.length = 0;
        finished = [];
        await ToolServer.deleteMany({});
        signOut();
        await testStartup.loginAsUser('user');
    });

    test('sealing keeps a value unreadable and gives it back whole, and a damaged seal gives nothing', () => {
        const sealed = seal({ key: 'good-key' });
        expect(sealed).not.toContain('good-key');
        expect(unseal(sealed)).toEqual({ key: 'good-key' });
        expect(unseal(`${sealed.slice(0, -4)}AAAA`)).toBeNull();
        expect(seal({ key: 'good-key' })).not.toBe(sealed);
    });

    test('a skill that uses a tool server says so, and counts it as ready only once that server is ready on the account', async () => {
        // Context7 is a tool people connect, so its skills are no longer in the library.
        const listed = (await client.get('/api/v1/skills', any)).data.skills;
        expect(listed.some((skill) => skill.source === 'context7' || skill.id.startsWith('context7'))).toBe(false);
        expect(TOOL_CATALOGUE.find((entry) => entry.name === 'Context7').address).toBe('https://mcp.context7.com/mcp');
        const one = listed.find((skill) => skill.toolServers.length > 0);
        const name = one.toolServers[0].name;
        const skillOf = async () => (await client.get('/api/v1/skills', any)).data.skills.find((skill) => skill.id === one.id);
        expect(one.toolServers[0].ready).toBe(false);
        const added = await add({ name, address: 'https://mcp.one.example/mcp' });
        expect(added.data.server.health.state).toBe('healthy');
        expect((await skillOf()).toolServers[0]).toEqual({ name, ready: true });
        expect((await client.get(`/api/v1/skills/${one.id}`, any)).data.skill.toolServers[0]).toEqual({ name, ready: true });
    });

    test('an app that lists its tools oddly is still added and checked, with only what can be kept', async () => {
        await testStartup.loginAsUser('user');
        const added = await add({ name: 'Odd app', address: 'https://odd.example/mcp' });
        expect(added.status).toBe(201);
        expect(added.data.server.health.state).toBe('healthy');
        expect(added.data.server.tools.map((tool) => tool.name)).toEqual(['fine', 'listed']);
        const checked = await client.post(`${api}/${added.data.server.id}/check`, {}, any);
        expect(checked.status).toBe(200);
        const stored = await ToolServer.findById(added.data.server.id);
        expect(stored.tools[0].toObject()).toMatchObject({ name: 'fine', title: null, description: '', input: { type: 'object' } });
        expect(stored.tools[1].input).toBeNull();
        await client.delete(`${api}/${added.data.server.id}`, any);
    });

    test('the list of online apps is served, and every entry is a named https address that can be added as it is', async () => {
        const response = await client.get('/api/v1/tools/catalogue', any);
        expect(response.status).toBe(200);
        expect(response.data.apps).toEqual(TOOL_CATALOGUE.map((entry) => ({ ...entry, keyNeeded: entry.signIn === 'key' })));
        expect(TOOL_CATALOGUE.length).toBeGreaterThanOrEqual(30);
        expect(new Set(TOOL_CATALOGUE.map((entry) => entry.name)).size).toBe(TOOL_CATALOGUE.length);
        expect(new Set(TOOL_CATALOGUE.map((entry) => entry.address)).size).toBe(TOOL_CATALOGUE.length);
        for (const entry of TOOL_CATALOGUE) {
            expect(toolSchemas.add.validate({ kind: 'remote', name: entry.name, address: entry.address }).error).toBeUndefined();
            expect(['account', 'key', 'none']).toContain(entry.signIn);
            if (entry.signIn === 'key') expect(Boolean(entry.key)).toBe(true);
            if (entry.signIn === 'account') expect(entry.key).toBeNull();
            if (entry.key) {
                expect(entry.key.page).toMatch(/^https:\/\//);
                expect(entry.key.steps.length).toBeGreaterThanOrEqual(3);
                expect(entry.key.cost.length).toBeGreaterThan(3);
            }
            expect(entry.does.length).toBeGreaterThan(10);
            expect(entry.group.length).toBeGreaterThan(3);
        }
        signOut();
        expect((await client.get('/api/v1/tools/catalogue', any)).status).toBe(401);
    });

    test('the suggested local apps are served, each with what starts it and what it needs first', async () => {
        const response = await client.get('/api/v1/tools/catalogue', any);
        expect(response.data.localApps).toEqual(TOOL_LOCAL_CATALOGUE);
        expect(TOOL_LOCAL_CATALOGUE.length).toBeGreaterThanOrEqual(12);
        expect(new Set(TOOL_LOCAL_CATALOGUE.map((entry) => entry.name)).size).toBe(TOOL_LOCAL_CATALOGUE.length);
        for (const entry of TOOL_LOCAL_CATALOGUE) {
            expect(entry.command).toMatch(/^[a-z]+$/);
            expect(entry.args).not.toMatch(/[;&|`$]/);
            expect(['maker', 'standard', 'community']).toContain(entry.by);
            expect(entry.needs.length).toBeGreaterThan(0);
            expect(entry.does.length).toBeGreaterThan(10);
            if (entry.by === 'community') expect(entry.caution).toMatch(/community/);
            if (entry.args.includes('<')) expect(entry.needs.join(' ')).toMatch(/Replace </);
            // What the page can check on the computer: the program it starts with and the app it works with; the
            // checked needs and the folder step are not repeated among its own steps.
            expect(['node', 'uv', 'docker', 'xcode', null]).toContain(entry.requires.program);
            expect(entry.folder).toBe(entry.args.includes('<folder>'));
            expect(entry.steps.join(' ')).not.toMatch(/has to be installed on this computer|^Replace <folder>/);
        }
        const by = (name) => TOOL_LOCAL_CATALOGUE.find((entry) => entry.name === name);
        expect(by('Blender').requires).toEqual({ program: 'uv', app: 'blender' });
        expect(by('Memory').requires).toEqual({ program: 'node', app: null });
        expect(by('Files on this computer')).toMatchObject({ folder: true, steps: [] });
    });

    test('every health state has a label, and every state but healthy says what is needed', () => {
        expect(Object.keys(TOOL_HEALTH).sort()).toEqual([...TOOL_HEALTH_STATES].sort());
        for (const [state, entry] of Object.entries(TOOL_HEALTH)) {
            expect(entry.label.length).toBeGreaterThan(0);
            expect(entry.needs.length > 0).toBe(state !== 'healthy');
        }
    });

    test('a remote server that answers is healthy and lists its tools, with read-only ones marked', async () => {
        const response = await add({ name: 'Notes', address: 'https://open.example/mcp' });
        expect(response.status).toBe(201);
        const { server } = response.data;
        expect(server.health.state).toBe('healthy');
        expect(server.health.needs).toEqual([]);
        expect(server.tools).toEqual([
            { name: 'find_page', title: 'Find a page', description: 'Finds a page by words in it', readOnly: true },
            { name: 'write_page', title: null, description: 'Writes a page', readOnly: false }
        ]);
        expect(server.signIn).toBe('none');
        const listed = await client.get(api, any);
        expect(listed.data.servers.map((one) => one.name)).toEqual(['Notes']);
    });

    test('a key is sent to the server, stored sealed, and never returned', async () => {
        const response = await add({ name: 'Keyed', address: 'https://keyed.example/mcp', key: 'good-key' });
        expect(response.data.server.health.state).toBe('healthy');
        expect(response.data.server.signIn).toBe('key');
        expect(calls[0].headers).toEqual({ Authorization: 'Bearer good-key' });
        const stored = await ToolServer.findOne({ name: 'Keyed' }).select('+sealed');
        expect(stored.sealed).not.toContain('good-key');
        expect(JSON.stringify((await client.get(api, any)).data)).not.toContain('good-key');
        expect(JSON.stringify(response.data)).not.toContain('good-key');
    });

    test('a wrong key is reported as refused, and replacing it makes the server healthy', async () => {
        const response = await add({ name: 'Keyed', address: 'https://keyed.example/mcp', key: 'wrong' });
        expect(response.data.server.health.state).toBe('refused');
        const fixed = await client.patch(`${api}/${response.data.server.id}`, { key: 'good-key' }, any);
        expect(fixed.data.server.health.state).toBe('healthy');
    });

    test('unreachable, blocked and empty servers are saved with a state that says what is needed', async () => {
        const down = (await add({ name: 'Down', address: 'https://down.example/mcp' })).data.server;
        const inside = (await add({ name: 'Inside', address: 'https://inside.example/mcp' })).data.server;
        const bare = (await add({ name: 'Bare', address: 'https://bare.example/mcp' })).data.server;
        expect([down.health.state, inside.health.state, bare.health.state]).toEqual(['unreachable', 'blocked', 'empty']);
        for (const server of [down, inside, bare]) expect(server.health.needs.length).toBeGreaterThan(0);
        expect(down.tools).toEqual([]);
    });

    test('on a hosted site an app that offers free keys needs one, and elsewhere it can be added without', async () => {
        const exa = TOOL_CATALOGUE.find((entry) => entry.name === 'Exa');
        const open = TOOL_CATALOGUE.find((entry) => entry.name === 'DeepWiki');
        expect((await add({ name: exa.name, address: exa.address })).status).toBe(201);
        await ToolServer.deleteMany({});

        const usual = process.env.NODE_ENV;
        process.env.NODE_ENV = 'production';
        try {
            const listed = (await client.get('/api/v1/tools/catalogue', any)).data.apps;
            expect(listed.filter((entry) => entry.keyNeeded).map((entry) => entry.name).sort()).toEqual(['Context7', 'Exa', 'Firecrawl', 'GitHub', 'Hugging Face']);
            const refused = await add({ name: exa.name, address: exa.address });
            expect(refused.status).toBe(422);
            expect(refused.data.action).toMatch(/free key/);
            expect(await ToolServer.countDocuments({})).toBe(0);
            expect((await add({ name: open.name, address: open.address })).status).toBe(201);
            calls.length = 0;
            expect((await add({ name: exa.name, address: exa.address, key: 'exa-key' })).status).toBe(201);
            expect(calls[0].headers).toEqual({ 'x-api-key': 'exa-key' });
        } finally {
            process.env.NODE_ENV = usual;
        }
    });

    test('a server that says it is taking too many requests is busy, not unreachable, and the way out is a key', async () => {
        const crowded = (await add({ name: 'Crowded', address: 'https://crowded.example/mcp' })).data.server;
        expect(crowded.health.state).toBe('busy');
        expect(crowded.health.label).toBe('Busy right now');
        expect(crowded.health.needs.join(' ')).toMatch(/your own key/);
    });

    test('an address that is not https, or has no name, is refused before anything is saved', async () => {
        expect((await add({ name: 'Plain', address: 'http://open.example/mcp' })).status).toBe(400);
        expect((await add({ address: 'https://open.example/mcp' })).status).toBe(400);
        expect((await add({ name: 'Mixed', address: 'https://open.example/mcp', localId: 'abcdefgh' })).status).toBe(400);
        expect(await ToolServer.countDocuments({})).toBe(0);
    });

    test('a server that wants an account says sign-in is needed, and signing in makes it healthy', async () => {
        const added = (await add({ name: 'Account', address: 'https://account.example/mcp' })).data.server;
        expect(added.health.state).toBe('signin');
        expect(added.signIn).toBe('account');

        const started = await client.post(`${api}/${added.id}/sign-in`, {}, any);
        expect(started.status).toBe(200);
        const state = new URL(started.data.url).searchParams.get('state');
        expect(state.length).toBeGreaterThan(20);

        signOut();
        const back = await client.client.get(`/api/v1/tools/callback?code=good-code&state=${state}`, { maxRedirects: 0, validateStatus: () => true });
        expect(back.status).toBe(302);
        expect(back.headers.location).toBe(`${process.env.APP_URL}/tools?signin=done`);
        expect(finished).toEqual([{ code: 'good-code', state }]);

        await testStartup.loginAsUser('user');
        const after = (await client.get(api, any)).data.servers[0];
        expect(after.health.state).toBe('healthy');
        expect(after.tools.length).toBe(2);
        const stored = await ToolServer.findById(added.id).select('+sealed +signInState');
        expect(stored.sealed).not.toContain('secret-access-token');
        expect(unseal(stored.sealed).tokens.access_token).toBe('secret-access-token');
        expect(stored.signInState).toBeNull();
        expect(JSON.stringify(after)).not.toContain('secret-access-token');
    });

    test('a sign-in that comes back with the wrong state or a bad code changes nothing', async () => {
        const added = (await add({ name: 'Account', address: 'https://account.example/mcp' })).data.server;
        const started = await client.post(`${api}/${added.id}/sign-in`, {}, any);
        const state = new URL(started.data.url).searchParams.get('state');
        const options = { maxRedirects: 0, validateStatus: () => true };
        const wrong = await client.client.get('/api/v1/tools/callback?code=good-code&state=someone-elses', options);
        expect(wrong.headers.location).toBe(`${process.env.APP_URL}/tools?signin=failed`);
        const bad = await client.client.get(`/api/v1/tools/callback?code=bad&state=${state}`, options);
        expect(bad.headers.location).toBe(`${process.env.APP_URL}/tools?signin=failed`);
        const again = await client.client.get(`/api/v1/tools/callback?code=good-code&state=${state}`, options);
        expect(again.headers.location).toBe(`${process.env.APP_URL}/tools?signin=failed`);
        expect((await client.get(api, any)).data.servers[0].health.state).toBe('signin');
    });

    test('a server with no sign-in to offer says so plainly', async () => {
        const added = (await add({ name: 'Down', address: 'https://down.example/mcp' })).data.server;
        const started = await client.post(`${api}/${added.id}/sign-in`, {}, any);
        expect(started.status).toBe(422);
        expect(started.data.action).toMatch(/key/);
    });

    test('checking again picks up a change and tells the person over the notification channel', async () => {
        const added = (await add({ name: 'Notes', address: 'https://open.example/mcp' })).data.server;
        await ToolServer.updateOne({ _id: added.id }, { address: 'https://down.example/mcp' });
        const sent = [];
        const service = getNotificationService();
        const original = service.sendToUser;
        service.sendToUser = (userId, message) => { sent.push(message); };
        try {
            const checked = await client.post(`${api}/${added.id}/check`, {}, any);
            expect(checked.data.server.health.state).toBe('unreachable');
            expect(checked.data.server.tools.length).toBe(2);
            await client.post(`${api}/${added.id}/check`, {}, any);
        } finally {
            service.sendToUser = original;
        }
        expect(sent.filter((message) => message.type === 'tools:changed')).toEqual([{ type: 'tools:changed', data: { id: added.id, health: 'unreachable' } }]);
    });

    test('one person cannot see, check, change or remove the tool servers of another', async () => {
        const added = (await add({ name: 'Mine', address: 'https://open.example/mcp' })).data.server;
        signOut();
        await testStartup.loginAsUser('creator');
        expect((await client.get(api, any)).data.servers).toEqual([]);
        expect((await client.post(`${api}/${added.id}/check`, {}, any)).status).toBe(404);
        expect((await client.patch(`${api}/${added.id}`, { name: 'Theirs' }, any)).status).toBe(404);
        expect((await client.post(`${api}/${added.id}/sign-in`, {}, any)).status).toBe(404);
        expect((await client.delete(`${api}/${added.id}`, any)).status).toBe(404);
        expect((await ToolServer.findById(added.id)).name).toBe('Mine');
    });

    test('renaming and removing work, the limit is twenty, and a signed-out visitor is turned away', async () => {
        const added = (await add({ name: 'Notes', address: 'https://open.example/mcp' })).data.server;
        const owner = (await ToolServer.findById(added.id)).owner;
        expect((await client.patch(`${api}/${added.id}`, { name: 'Notebook' }, any)).data.server.name).toBe('Notebook');
        expect((await client.delete(`${api}/${added.id}`, any)).status).toBe(200);
        expect(await ToolServer.countDocuments({})).toBe(0);

        await ToolServer.insertMany(Array.from({ length: 20 }, (unused, index) => ({ owner, name: `s${index}`, kind: 'remote', address: 'https://open.example/mcp' })));
        expect((await add({ name: 'One more', address: 'https://open.example/mcp' })).status).toBe(422);

        signOut();
        expect((await client.get(api, any)).status).toBe(401);
    });

    describe('On a linked computer', () => {
        const fakeApp = (deviceId, key, answer) => new Promise((resolve) => {
            const ws = new WebSocket(`ws://localhost:${testStartup.port}/devices`);
            const app = { ws, asked: [] };
            open.push(ws);
            ws.addEventListener('open', () => ws.send(JSON.stringify({ type: 'hello', deviceId, key })));
            ws.addEventListener('message', (event) => {
                const message = JSON.parse(event.data);
                if (message.type === 'welcome') return resolve(app);
                if (message.type !== 'tools') return undefined;
                app.asked.push({ action: message.action, localId: message.localId });
                const data = answer(message);
                return data ? ws.send(JSON.stringify({ id: message.id, type: 'answer', data })) : undefined;
            });
        });
        const link = async () => {
            const response = await client.post('/api/v1/devices/link', { hostname: `toolbox-${Date.now()}`, hardware }, any);
            expect(response.status).toBe(201);
            return { id: response.data.device.id, key: response.data.key };
        };
        const addLocal = (device, localId = 'blender-1234') => client.post(api, { kind: 'local', name: 'Blender', device, localId }, any);

        test('a local server on a computer that is not connected is saved as offline', async () => {
            const { id } = await link();
            const response = await addLocal(id);
            expect(response.status).toBe(201);
            expect(response.data.server.health.state).toBe('offline');
            expect(response.data.server.kind).toBe('local');
            expect(response.data.server.address).toBeNull();
        });

        test('a connected computer is asked, and what its desktop app reports is recorded', async () => {
            const { id, key } = await link();
            let reply = { state: 'healthy', tools: [{ name: 'make_cube', description: 'Adds a cube', readOnly: false }] };
            const app = await fakeApp(id, key, () => reply);
            const added = (await addLocal(id)).data.server;
            expect(app.asked).toEqual([{ action: 'check', localId: 'blender-1234' }]);
            expect(added.health.state).toBe('healthy');
            expect(added.tools.map((tool) => tool.name)).toEqual(['make_cube']);

            reply = { state: 'stopped', detail: 'The program uvx was not found.' };
            const checked = (await client.post(`${api}/${added.id}/check`, {}, any)).data.server;
            expect(checked.health.state).toBe('stopped');
            expect(checked.health.detail).toBe('The program uvx was not found.');
            expect(checked.tools.map((tool) => tool.name)).toEqual(['make_cube']);

            // The tool server answers but the app it controls does not: its tools are kept, the reason shown, and it is
            // not Ready, so chats do not offer tools that would fail.
            reply = { state: 'waiting', detail: 'Blender did not answer. Open Blender and start its MCP server.', tools: [{ name: 'get_scene_info', description: 'Reads the scene', readOnly: true }] };
            const waiting = (await client.post(`${api}/${added.id}/check`, {}, any)).data.server;
            expect(waiting.health).toMatchObject({ state: 'waiting', label: 'App not open', detail: 'Blender did not answer. Open Blender and start its MCP server.' });
            expect(waiting.tools.map((tool) => tool.name)).toEqual(['get_scene_info']);
            expect((await addLocal(id)).status).toBe(409);
        });

        test('a desktop app that does not answer a check in time is reported as such', async () => {
            const { id, key } = await link();
            await fakeApp(id, key, () => null);
            const usual = deviceGateway.askMs;
            deviceGateway.askMs = 200;
            try {
                expect((await addLocal(id)).data.server.health).toMatchObject({ state: 'outdated', label: 'No answer in time' });
            } finally {
                deviceGateway.askMs = usual;
            }
        });

        test('a computer that belongs to someone else cannot be used', async () => {
            const { id } = await link();
            signOut();
            await testStartup.loginAsUser('creator');
            expect((await addLocal(id)).status).toBe(404);
        });
    });
});

describe('Online model providers', () => {
    const any = { validateStatus: () => true };
    const api = '/api/v1/providers';
    const asked = [];
    const through = (id) => ({ headers: { 'X-Mollama-Device': id }, validateStatus: () => true });
    const signOut = () => {
        client.clearCookies();
        client.authenticatedAs = null;
    };
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const stream = (events) => new Response(new ReadableStream({
        start(controller) {
            for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`));
            controller.close();
        }
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });

    // Stands in for every online service: what a key does is read from the key itself.
    const service = async (address, init = {}) => {
        const url = new URL(String(address));
        const key = new Headers(init.headers || {}).get('authorization')?.replace('Bearer ', '') || '';
        const body = init.body ? JSON.parse(init.body) : null;
        asked.push({ host: url.host, path: url.pathname, key, body });
        if (key === 'bad-key-0000') return json({ error: { message: 'invalid key' } }, 401);
        if (key === 'odd-key-0000') return json({ error: { code: 400, message: 'Please pass a valid API key' } }, 400);
        if (key === 'poor-key-0000') return json({ error: { message: 'insufficient balance' } }, 402);
        if (key === 'slow-key-0000') return json({ error: { message: 'slow down' } }, 429);
        if (url.host === 'api.anthropic.com') {
            asked.at(-1).version = new Headers(init.headers || {}).get('anthropic-version');
            if (key !== 'good-key-0000') return json({ type: 'error', error: { type: 'authentication_error', message: 'invalid x-api-key' } }, 401);
            if (url.pathname === '/v1/models') return json({ data: [{ type: 'model', id: 'claude-large', display_name: 'Claude Large', max_input_tokens: 1000000, max_tokens: 128000, capabilities: { image_input: { supported: true } } }], has_more: false, first_id: 'claude-large', last_id: 'claude-large' });
            if (url.pathname === '/v1/messages') {
                // "Work it out" makes Claude stream a calculator call in pieces; "cut" stops it at the length limit mid-call.
                const last = body.messages.at(-1);
                const wanted = typeof last?.content === 'string' && last.content.includes('Work it out');
                if (body.tools && wanted) {
                    const cut = last.content.includes('gets cut');
                    const calling = [
                        ['message_start', { type: 'message_start', message: { id: 'msg_2', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 30, output_tokens: 1 } } }],
                        ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }],
                        ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Let me work it out. ' } }],
                        ['content_block_stop', { type: 'content_block_stop', index: 0 }],
                        ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'tool_use', id: 'toolu_a', name: 'calculator', input: {} } }],
                        ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: '{"expres' } }],
                        ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'input_json_delta', partial_json: 'sion":"6 * 7"}' } }],
                        ['content_block_stop', { type: 'content_block_stop', index: 1 }],
                        ['message_delta', { type: 'message_delta', delta: { stop_reason: cut ? 'max_tokens' : 'tool_use', stop_sequence: null }, usage: { output_tokens: 20 } }],
                        ['message_stop', { type: 'message_stop' }]
                    ];
                    return new Response(calling.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join(''), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
                }
                const events = [
                    ['message_start', { type: 'message_start', message: { id: 'msg_1', type: 'message', role: 'assistant', model: body.model, content: [], stop_reason: null, stop_sequence: null, usage: { input_tokens: 30, output_tokens: 1 } } }],
                    ['content_block_start', { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } }],
                    ['content_block_delta', { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Considering. ' } }],
                    ['content_block_stop', { type: 'content_block_stop', index: 0 }],
                    ['content_block_start', { type: 'content_block_start', index: 1, content_block: { type: 'text', text: '' } }],
                    ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Hello from ' } }],
                    ['content_block_delta', { type: 'content_block_delta', index: 1, delta: { type: 'text_delta', text: 'Claude.' } }],
                    ['content_block_stop', { type: 'content_block_stop', index: 1 }],
                    ['message_delta', { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 12 } }],
                    ['message_stop', { type: 'message_stop' }]
                ];
                return new Response(events.map(([name, data]) => `event: ${name}\ndata: ${JSON.stringify(data)}\n\n`).join(''), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
            }
        }
        if (url.pathname.endsWith('/api/tags')) return json({ models: [{ name: 'kimi-k3', capabilities: ['completion', 'vision'] }, { name: 'embed-one', capabilities: ['embedding'] }] });
        if (url.pathname.endsWith('/models')) {
            return json({ data: key === 'none-key-0000' ? [] : [
                { id: 'big-one', context_length: 200000, supports_image_in: true },
                { id: 'models/small-one' },
                { id: 'text-embedding-3' },
                { id: 'whisper-9' }
            ] });
        }
        if (url.pathname.endsWith('/chat/completions')) {
            if (!body.stream) return json({ choices: [{ message: { content: 'A short summary.' } }], usage: { prompt_tokens: 9, completion_tokens: 4 } });
            return stream([
                { choices: [{ delta: { reasoning_content: 'Let me think. ' } }] },
                { choices: [{ delta: { content: 'Hello ' } }] },
                { choices: [{ delta: { content: [{ type: 'text', text: 'from online.' }] } }] },
                { choices: [], usage: { prompt_tokens: 21, completion_tokens: 7 }, timings: { prompt_n: 6, prompt_ms: 3000, predicted_n: 7, predicted_ms: 2000, cache_n: 15 } },
                '[DONE]'
            ]);
        }
        return json({ error: { message: 'no such path' } }, 404);
    };
    const add = (kind, key = 'good-key-0000') => client.post(api, { kind, key }, any);

    beforeAll(() => setCloudFetch(service));
    afterAll(async () => {
        setCloudFetch();
        await Provider.deleteMany({});
    });
    beforeEach(async () => {
        asked.length = 0;
        await Provider.deleteMany({});
        signOut();
        await testStartup.loginAsUser('user');
    });

    test('every suggested service has a secure address, a key page and steps, and every state says what is needed', () => {
        expect(CLOUD_PROVIDERS.length).toBeGreaterThanOrEqual(10);
        // Ollama's own cloud models gave way to Cloud on 2026-11-27, so Ollama is no longer a service to connect.
        expect(CLOUD_PROVIDERS.some((entry) => entry.id === 'ollama')).toBe(false);
        expect(new Set(CLOUD_PROVIDERS.map((entry) => entry.id)).size).toBe(CLOUD_PROVIDERS.length);
        for (const entry of CLOUD_PROVIDERS) {
            expect(entry.base).toMatch(/^https:\/\/[^/]+/);
            expect(entry.base.endsWith('/')).toBe(false);
            expect(entry.key.page).toMatch(/^https:\/\//);
            expect(entry.key.steps.length).toBe(3);
            expect(providerSchemas.add.validate({ kind: entry.id, key: 'good-key-0000' }).error).toBeUndefined();
        }
        expect(Object.keys(PROVIDER_HEALTH).sort()).toEqual([...PROVIDER_HEALTH_STATES].sort());
        for (const [state, entry] of Object.entries(PROVIDER_HEALTH)) expect(entry.needs.length > 0).toBe(state !== 'healthy');
        for (const code of ['KEY_REFUSED', 'OUT_OF_CREDIT', 'PROVIDER_BUSY', 'PROVIDER_DOWN']) expect(new OllamaError(code).code).toBe(code);
    });

    test('adding a service with a working key lists its chat models, and the key is sealed and never returned', async () => {
        const response = await add('openai');
        expect(response.status).toBe(201);
        const { provider } = response.data;
        expect(provider.health.state).toBe('healthy');
        expect(provider.models).toEqual(['big-one', 'small-one']);
        expect(asked[0]).toMatchObject({ host: 'api.openai.com', path: '/v1/models', key: 'good-key-0000' });
        const stored = await Provider.findById(provider.id).select('+sealed');
        expect(stored.sealed).not.toContain('good-key-0000');
        expect(unseal(stored.sealed)).toEqual({ key: 'good-key-0000' });
        const listed = await client.get(api, any);
        expect(JSON.stringify(listed.data)).not.toContain('good-key-0000');
        expect(JSON.stringify(response.data)).not.toContain('good-key-0000');
        expect(listed.data.providers.map((one) => one.name)).toEqual(['OpenAI']);
        expect(listed.data.suggested.map((one) => one.id)).toEqual(CLOUD_PROVIDERS.map((one) => one.id));
        expect(listed.data.suggested[0].base).toBeUndefined();
    });

    test('Ollama can no longer be connected: Cloud took the place of its cloud models', async () => {
        expect((await add('ollama')).status).toBe(404);
    });

    test('a service that lists its models to anyone is still asked to prove the key, and one that answers a bad key oddly is understood', async () => {
        expect((await add('openrouter', 'bad-key-0000')).data.provider.health.state).toBe('refused');
        expect(asked.some((one) => one.host === 'openrouter.ai' && one.path === '/api/v1/key')).toBe(true);
        expect((await add('google', 'odd-key-0000')).data.provider.health.state).toBe('refused');
    });

    test('the models Ollama runs online are read without a key, and a library entry is matched by its exact size or its bare name', async () => {
        setCloudFetch(service);
        const names = await ollamaOnlineNames();
        expect([...names]).toEqual(['kimi-k3', 'embed-one']);
        expect(asked.at(-1)).toMatchObject({ host: 'ollama.com', path: '/api/tags', key: '' });
        asked.length = 0;
        await ollamaOnlineNames();
        expect(asked.length).toBe(0);

        const listed = new Set(['gpt-oss:120b', 'kimi-k3', 'deepseek-v4-pro:0813']);
        expect(runsOnline({ tag: 'gpt-oss:120b' }, listed)).toBe(true);
        expect(runsOnline({ tag: 'gpt-oss:20b' }, listed)).toBe(false);
        expect(runsOnline({ tag: 'kimi-k3', cloudOnly: true }, listed)).toBe(true);
        expect(runsOnline({ tag: 'deepseek-v4-pro', cloudOnly: true }, listed)).toBe(true);
        expect(runsOnline({ tag: 'deepseek-v4-pro' }, listed)).toBe(false);
        expect(runsOnline({ tag: 'llama3.2:3b' }, listed)).toBe(false);
    });

    test('a refused key, an empty account, no credit and a busy service are told apart, and a new key puts it right', async () => {
        const refused = (await add('openai', 'bad-key-0000')).data.provider;
        const credit = (await add('deepseek', 'poor-key-0000')).data.provider;
        const busy = (await add('groq', 'slow-key-0000')).data.provider;
        const empty = (await add('mistral', 'none-key-0000')).data.provider;
        expect([refused.health.state, credit.health.state, busy.health.state, empty.health.state]).toEqual(['refused', 'credit', 'busy', 'empty']);
        for (const one of [refused, credit, busy, empty]) expect(one.health.needs.length).toBeGreaterThan(0);
        const fixed = await client.patch(`${api}/${refused.id}`, { key: 'good-key-0000' }, any);
        expect(fixed.data.provider.health.state).toBe('healthy');
        expect((await client.post(`${api}/${credit.id}/check`, {}, any)).data.provider.health.state).toBe('credit');
    });

    test('an unknown service, a second copy of the same one and a key that is too short are refused', async () => {
        expect((await add('nowhere')).status).toBe(404);
        expect((await add('openai')).status).toBe(201);
        expect((await add('openai')).status).toBe(409);
        expect((await client.post(api, { kind: 'groq', key: 'x' }, any)).status).toBe(400);
        expect((await client.post(api, { kind: 'groq' }, any)).status).toBe(400);
    });

    test('a connected service appears among the computers only when asked for, with its models ready to chat', async () => {
        const { provider } = (await add('moonshot')).data;
        const plain = (await client.get('/api/v1/devices', any)).data.devices;
        expect(plain.some((device) => device.kind === 'cloud')).toBe(false);
        const withOnline = (await client.get('/api/v1/devices?with=online', any)).data.devices;
        const entry = withOnline.find((device) => device.id === provider.id);
        expect(entry).toMatchObject({ kind: 'cloud', name: 'Moonshot (online)', online: true, paused: false, ollama: { available: true, modelCount: 2 } });

        const models = (await client.client.get('/api/v1/models', through(provider.id))).data;
        expect(models.online).toBe(true);
        expect(models.device).toBe(provider.id);
        expect(models.models.map((model) => model.displayName)).toEqual(['Big One', 'Small One']);
        expect(models.models.map((model) => model.name)).toEqual(['big-one', 'small-one']);
        expect(models.models[0]).toMatchObject({ ready: true, canChat: true, contextLength: 200000, fit: { verdict: 'cloud', label: 'Online', fits: true } });
        expect(models.models[0].capabilities).toContain('vision');

        // The app's watcher must not move a person off an online service: it counts as ready.
        const status = (await client.client.get('/api/v1/setup/status', through(provider.id))).data;
        expect(status.ready).toBe(provider.id);
        expect(status.account.available).toBe(true);
    });

    test('a chat on an online model streams the reply, shows its thinking, counts its tokens and sends only the conversation', async () => {
        const { provider } = (await add('moonshot')).data;
        const made = await client.post('/api/v1/chats', { model: 'big-one', device: provider.id }, any);
        expect(made.status).toBe(201);
        expect(made.data.chat.device).toBe(provider.id);
        asked.length = 0;
        const sent = await client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content: 'Say hello' }, { responseType: 'text', validateStatus: () => true });
        expect(sent.status).toBe(200);
        const events = String(sent.data).trim().split('\n').map((line) => JSON.parse(line));
        expect(events.filter((event) => event.type === 'thinking').map((event) => event.text).join('')).toBe('Let me think. ');
        expect(events.filter((event) => event.type === 'token').map((event) => event.text).join('')).toBe('Hello from online.');
        const done = events.find((event) => event.type === 'done');
        expect(done.reply.content).toBe('Hello from online.');
        // Where the time went is kept: reading, writing, and how much of what was sent the service had already read.
        expect(done.reply.stats).toMatchObject({ requests: 1, sentTokens: 21, cachedTokens: 15, readSeconds: 3, writeSeconds: 2, toolSeconds: 0, tokensPerSecond: 3.5 });
        expect(done.reply.stats.evalCount).toBe(7);
        expect(done.reply.stats.promptEvalCount).toBe(21);

        const call = asked.find((one) => one.path.endsWith('/chat/completions'));
        expect(call).toMatchObject({ host: 'api.moonshot.ai', key: 'good-key-0000' });
        expect(call.body.model).toBe('big-one');
        expect(call.body.stream).toBe(true);
        expect(call.body.messages.at(-1)).toEqual({ role: 'user', content: 'Say hello' });
        // Besides the conversation, the functions every chat is offered: the search of the skill library and the built-in tools.
        expect(Object.keys(call.body).sort()).toEqual(['messages', 'model', 'stream', 'stream_options', 'tools']);
        expect(call.body.tools.map((tool) => tool.function.name)).toEqual(['open_component', 'open_skill_file', 'open_skill', 'find_skill', 'ask_user', 'save_note', 'compress_context', 'list_my_files', 'read_my_file', 'save_to_files', 'date_time', 'calculator', 'read_web_page']);
        expect(call.body.options).toBeUndefined();
        expect(call.body.keep_alive).toBeUndefined();

        // An online model is measured against what its own service says it reads, not the limit kept for a computer's memory.
        expect(done.context.capacityTokens).toBeGreaterThan(32768);
        expect(done.context.percent).toBeLessThan(5);
    });

    test('Claude is reached through its own library: a dated request, its own request shape, and its thinking shown', async () => {
        const { provider } = (await add('anthropic')).data;
        expect(provider.health.state).toBe('healthy');
        expect(provider.models).toEqual(['claude-large']);
        expect(asked[0]).toMatchObject({ host: 'api.anthropic.com', path: '/v1/models', key: 'good-key-0000' });
        expect(asked[0].version).toMatch(/^\d{4}-\d{2}-\d{2}$/);
        expect((await Provider.findById(provider.id)).models[0]).toMatchObject({ contextLength: 1000000, maxOutput: 128000, vision: true });

        const made = await client.post('/api/v1/chats', { model: 'claude-large', device: provider.id }, any);
        asked.length = 0;
        const sent = await client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content: 'Say hello' }, { responseType: 'text', validateStatus: () => true });
        const events = String(sent.data).trim().split('\n').map((line) => JSON.parse(line));
        expect(events.filter((event) => event.type === 'thinking').map((event) => event.text).join('')).toBe('Considering. ');
        expect(events.filter((event) => event.type === 'token').map((event) => event.text).join('')).toBe('Hello from Claude.');
        const done = events.find((event) => event.type === 'done');
        expect(done.reply.stats).toMatchObject({ evalCount: 12, promptEvalCount: 30 });

        const call = asked.find((one) => one.path === '/v1/messages');
        expect(call.body.model).toBe('claude-large');
        expect(call.body.max_tokens).toBe(64000);
        expect(call.body.stream).toBe(true);
        expect(typeof call.body.system).toBe('string');
        expect(call.body.messages.every((message) => message.role !== 'system')).toBe(true);
        expect(call.body.messages.at(-1)).toEqual({ role: 'user', content: 'Say hello' });
        expect(call.body.temperature).toBeUndefined();

        expect((await add('anthropic', 'bad-key-0000')).status).toBe(409);
        await Provider.deleteMany({});
        expect((await add('anthropic', 'bad-key-0000')).data.provider.health.state).toBe('refused');
    });

    test('a call Claude is writing is shown as it streams, and a call cut off by the length limit is never run', async () => {
        const { provider } = (await add('anthropic')).data;
        const made = await client.post('/api/v1/chats', { model: 'claude-large', device: provider.id }, any);
        const say = async (content) => {
            const sent = await client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content }, { responseType: 'text', validateStatus: () => true });
            return String(sent.data).trim().split('\n').map((line) => JSON.parse(line));
        };
        asked.length = 0;
        const events = await say('Work it out: 6 * 7');
        // The memory list names the online model with how it used its context, and claims no memory for it.
        const service = (await client.get('/api/v1/devices/memory')).data.online.find((one) => one.id === provider.id);
        expect(service.models).toEqual([expect.objectContaining({ name: 'claude-large', displayName: 'Claude Large', source: 'online', state: 'idle', sizeMb: null, context: 1000000 })]);
        expect(service.models[0].use).toMatchObject({ now: false, total: 1000000, steps: 2 });
        // Every tool is sent with eager input streaming, and the call's input reaches the page piece by piece.
        const first = asked.find((one) => one.path === '/v1/messages');
        expect(first.body.tools.length).toBeGreaterThan(0);
        expect(first.body.tools.every((tool) => tool.eager_input_streaming === true)).toBe(true);
        expect(events.filter((event) => event.type === 'draft').map((event) => event.text)).toEqual(['{"expres', 'sion":"6 * 7"}']);
        expect(events.find((event) => event.type === 'tool')).toMatchObject({ tool: 'Calculator' });
        const second = asked.filter((one) => one.path === '/v1/messages')[1];
        expect(JSON.stringify(second.body.messages.at(-1))).toContain('42');

        // Cut off at the length limit, the half-written call is not run; the model is asked to go on instead.
        asked.length = 0;
        const cut = await say('Work it out, but this one gets cut');
        expect(cut.find((event) => event.type === 'tool')).toMatchObject({ tool: 'Calculator', input: 'cut off' });
        expect(cut.find((event) => event.type === 'toolFailed')).toMatchObject({ failed: 'cut' });
        // It is told at once, and asked again.
        const calls = asked.filter((one) => one.path === '/v1/messages');
        expect(calls).toHaveLength(2);
        expect(JSON.stringify(calls[1].body.messages.at(-1))).toContain('Your call to calculator was cut off because you ran out of room, and it was not run.');
    });

    test('a key that stops working mid-use ends the reply with a plain reason', async () => {
        const { provider } = (await add('openai')).data;
        const made = await client.post('/api/v1/chats', { model: 'big-one', device: provider.id }, any);
        await Provider.updateOne({ _id: provider.id }, { sealed: seal({ key: 'bad-key-0000' }) });
        const sent = await client.client.post(`/api/v1/chats/${made.data.chat.id}/messages`, { content: 'Hello?' }, { responseType: 'text', validateStatus: () => true });
        const events = String(sent.data).trim().split('\n').map((line) => JSON.parse(line));
        const failed = events.find((event) => event.type === 'error');
        expect(failed.code).toBe('KEY_REFUSED');
        expect(failed.message).toMatch(/did not accept your key/);
    });

    test('one person cannot see, use, check, change or remove a service another person connected', async () => {
        const { provider } = (await add('openai')).data;
        signOut();
        await testStartup.loginAsUser('creator');
        expect((await client.get(api, any)).data.providers).toEqual([]);
        expect((await client.get('/api/v1/devices?with=online', any)).data.devices.some((device) => device.id === provider.id)).toBe(false);
        expect((await client.post(`${api}/${provider.id}/check`, {}, any)).status).toBe(404);
        expect((await client.patch(`${api}/${provider.id}`, { key: 'good-key-0000' }, any)).status).toBe(404);
        expect((await client.delete(`${api}/${provider.id}`, any)).status).toBe(404);
        const models = (await client.client.get('/api/v1/models', through(provider.id))).data;
        expect(models.online).toBeUndefined();
        expect((await Provider.findById(provider.id)).name).toBe('OpenAI');
    });

    test('removing a service works, and a signed-out visitor is turned away', async () => {
        const { provider } = (await add('groq')).data;
        expect((await client.delete(`${api}/${provider.id}`, any)).status).toBe(200);
        expect(await Provider.countDocuments({})).toBe(0);
        signOut();
        expect((await client.get(api, any)).status).toBe(401);
    });
});

describe('Tools in chats', () => {
    const any = { validateStatus: () => true };
    const post = (path, body, config) => client.post(`/api/v1${path}`, body, { validateStatus: () => true, ...config });
    const called = [];
    const signOut = () => {
        client.clearCookies();
        client.authenticatedAs = null;
    };
    const SERVER_TOOLS = [
        { name: 'find_page', title: 'Find a page', description: 'Finds a page', annotations: { readOnlyHint: true }, inputSchema: { type: 'object', properties: { words: { type: 'string' } } } },
        { name: 'write_page', description: 'Writes a page', inputSchema: { type: 'object', properties: { text: { type: 'string' } } } }
    ];
    const connector = async () => ({
        listTools: async () => ({ tools: SERVER_TOOLS }),
        callTool: async (params) => {
            called.push(params);
            if (params.arguments?.words === 'broken') return { isError: true, content: [{ type: 'text', text: 'No page has those words.' }] };
            if (params.arguments?.words === 'huge') return { content: [{ type: 'text', text: 'x'.repeat(50000) }] };
            if (params.arguments?.words === 'slow') throw new Error('Request timed out');
            return { content: [{ type: 'text', text: params.name === 'find_page' ? 'Found: the launch plan.' : 'Saved.' }] };
        },
        close: async () => {}
    });
    const newChat = async (body = {}) => (await post('/chats', { model: 'qwen2.5-coder:7b', ...body })).data.chat;
    const send = async (chatId, content = 'do it') => {
        const response = await post(`/chats/${chatId}/messages`, { content }, { responseType: 'text', transformResponse: [(data) => data] });
        return String(response.data).trim().split('\n').map((line) => JSON.parse(line));
    };
    const until = async (check) => {
        for (let attempt = 0; attempt < 100; attempt += 1) {
            if (await check()) return true;
            await new Promise((resolve) => setTimeout(resolve, 30));
        }
        return false;
    };
    const addServer = async () => (await post('/tools/servers', { kind: 'remote', name: 'Notes', address: 'https://notes.example/mcp' })).data.server;
    const toolTurns = (request) => request.messages.filter((message) => message.role === 'tool');

    beforeAll(() => {
        setOllamaClientFactory(fakeOllama);
        setToolConnector(connector);
    });
    afterAll(async () => {
        setToolConnector();
        await ToolServer.deleteMany({});
    });
    beforeEach(async () => {
        resetState();
        called.length = 0;
        await ToolServer.deleteMany({});
        signOut();
        await testStartup.loginAsUser('user');
    });

    test('the built-in tools work on their own: sums are exact, nothing but sums is run, and a bad time zone is said plainly', async () => {
        const tool = (id) => BUILTIN_TOOLS.find((one) => one.id === id);
        expect(await tool('calculator').run({ expression: '(12.5 * 4) / 5 ^ 2' })).toBe('2');
        expect(await tool('calculator').run({ expression: '1,000 + 1' })).toBe('1001');
        expect(await tool('calculator').run({ expression: 'process.exit()' })).toMatch(/not an arithmetic expression/);
        expect(await tool('calculator').run({ expression: '1/0' })).toMatch(/not a finite number/);
        expect(await tool('date_time').run({ timezone: 'Europe/London' })).toMatch(/\d{4}/);
        expect(await tool('date_time').run({ timezone: 'Nowhere/Place' })).toMatch(/not one I know/);
        expect(await tool('read_web_page').run({ url: 'http://plain.example' })).toMatch(/https/);
    });

    test('what a chat can switch on is listed, and the choice is kept with the chat', async () => {
        const server = await addServer();
        const listed = (await client.get('/api/v1/skills', any)).data.tools;
        expect(listed.filter((tool) => tool.kind === 'builtin').map((tool) => tool.id)).toEqual(['date_time', 'calculator', 'read_web_page']);
        expect(listed.find((tool) => tool.id === server.id)).toMatchObject({ name: 'Notes', kind: 'remote', ready: true, count: 2 });

        const chat = await newChat({ tools: ['calculator', server.id] });
        expect(chat.tools).toEqual(['calculator', server.id]);
        const changed = await client.patch(`/api/v1/chats/${chat.id}`, { tools: [] }, any);
        expect(changed.data.chat.tools).toEqual([]);
        expect((await post('/chats', { tools: ['Not Valid!'] })).status).toBe(400);
    });

    test('the built-in tools are always offered, run when called, and their answers reach the model', async () => {
        // Nothing is switched on for this chat: the built-in tools need no switch.
        const chat = await newChat();
        state.toolsSeen = [];
        state.toolPlan = [[['calculator', { expression: '6 * 7' }]]];
        const events = await send(chat.id, 'what is six times seven');
        expect(state.toolsSeen[0].map((tool) => tool.function.name)).toEqual(['open_component', 'open_skill_file', 'open_skill', 'find_skill', 'ask_user', 'save_note', 'compress_context', 'list_my_files', 'read_my_file', 'save_to_files', 'date_time', 'calculator', 'read_web_page']);
        expect(JSON.stringify(state.chatCalls[0].messages)).not.toContain('You have tools for this chat');
        expect(events.find((event) => event.type === 'tool')).toMatchObject({ tool: 'Calculator', input: '{"expression":"6 * 7"}' });
        expect(toolTurns(state.chatCalls[1])).toEqual([{ role: 'tool', tool_name: 'calculator', content: '42' }]);
        const done = events.find((event) => event.type === 'done');
        expect(done.reply.steps).toEqual([expect.objectContaining({ tool: 'Calculator', failed: null })]);
    });

    test('a chat adds no tools of its own unless a connected one is switched on, and a model that cannot use tools is offered none at all', async () => {
        const plain = await newChat();
        await send(plain.id);
        expect(state.chatCalls[0].tools).toBeUndefined();

        resetState();
        setWordRoom(Infinity);
        state.noTools = true;
        state.toolsSeen = [];
        const chat = await newChat({ tools: ['calculator'] });
        await send(chat.id);
        expect(state.toolsSeen).toEqual([null]);
    });

    test('past the hourly limit on tool calls a call is not run and the model is told why, and an hour later calls run again', async () => {
        // The real limit is 120 calls a person an hour; 2 shows the same rule. Only the clock is faked, so the server's
        // own timers still run.
        setToolCallLimit(2);
        vi.useFakeTimers({ toFake: ['Date'] });
        try {
            const chat = await newChat();
            state.toolPlan = [[['calculator', { expression: '1 + 1' }], ['calculator', { expression: '2 + 2' }], ['calculator', { expression: '3 + 3' }]]];
            const events = await send(chat.id, 'add these');
            expect(toolTurns(state.chatCalls[1]).map((turn) => turn.content)).toEqual(['2', '4', 'The limit on tool use for this hour has been reached. Answer without tools and say so.']);
            expect(events.filter((event) => event.type === 'toolFailed').map((event) => event.failed)).toEqual(['limited']);

            // Still inside the hour: refused.
            vi.setSystemTime(Date.now() + 59 * 60 * 1000);
            resetState();
            // A sign-in lasts less than an hour, so the person signs in again, as they would.
            signOut();
            await testStartup.loginAsUser('user');
            state.toolPlan = [[['calculator', { expression: '4 + 4' }]]];
            await send(chat.id, 'and this');
            expect(toolTurns(state.chatCalls[1])[0].content).toMatch(/^The limit on tool use for this hour/);

            // An hour after the first call, the count starts again.
            vi.setSystemTime(Date.now() + 2 * 60 * 1000);
            resetState();
            signOut();
            await testStartup.loginAsUser('user');
            state.toolPlan = [[['calculator', { expression: '5 + 5' }]]];
            await send(chat.id, 'and now');
            expect(toolTurns(state.chatCalls[1])[0].content).toBe('10');
        } finally {
            vi.useRealTimers();
            setToolCallLimit(null);
        }
    });

    test('an answer far too long is cut to the limit, and a call that fails or times out is said plainly while the reply goes on', async () => {
        const server = await addServer();
        const chat = await newChat({ tools: [server.id] });
        state.toolPlan = [[['notes_find_page', { words: 'huge' }]], [['notes_find_page', { words: 'slow' }]]];
        const events = await send(chat.id, 'find everything');
        const long = toolTurns(state.chatCalls[1])[0].content;
        expect(long.length).toBeLessThan(20100);
        expect(long.startsWith('x'.repeat(1000))).toBe(true);
        expect(events.filter((event) => event.type === 'toolFailed')).toHaveLength(1);
        expect(toolTurns(state.chatCalls[2])[1].content).toMatch(/\S/);
        expect(events.find((event) => event.type === 'done').reply.steps.map((step) => step.failed)).toEqual([null, expect.any(String)]);
        expect(events.find((event) => event.type === 'done').reply.steps[0].answer.length).toBeLessThanOrEqual(1503);
    });

    test('a tool from a tool server is offered under its own name, called on that server, and a failure is passed on plainly', async () => {
        const server = await addServer();
        const chat = await newChat({ tools: [server.id] });
        state.toolPlan = [[['notes_find_page', { words: 'launch' }]], [['notes_find_page', '{"words":"broken"}']]];
        const events = await send(chat.id, 'find the launch plan');
        expect(state.chatCalls[0].tools.map((tool) => tool.function.name)).toEqual(['notes_find_page', 'notes_write_page']);
        expect(called).toEqual([{ name: 'find_page', arguments: { words: 'launch' } }, { name: 'find_page', arguments: { words: 'broken' } }]);
        expect(events.filter((event) => event.type === 'tool').map((event) => event.tool)).toEqual(['Notes: Find a page', 'Notes: Find a page']);
        expect(toolTurns(state.chatCalls[1])[0].content).toBe('Found: the launch plan.');
        expect(toolTurns(state.chatCalls[2])[1].content).toBe('No page has those words.');
        expect(events.filter((event) => event.type === 'toolFailed').map((event) => event.failed)).toEqual(['failed']);
        expect(events.some((event) => event.type === 'permission')).toBe(false);
    });

    test('a tool that changes something waits for the person: allowed once it runs, refused it does not, and always stops the asking', async () => {
        const server = await addServer();
        const chat = await newChat({ tools: [server.id] });
        const turn = async (answer) => {
            state.toolPlan = [[['notes_write_page', { text: 'hello' }]]];
            state.chatCalls = [];
            const pending = send(chat.id, 'save this');
            let asked = false;
            if (answer) {
                asked = await until(() => waitingPermissions().some((waiting) => waiting.chatId === chat.id));
                if (asked) expect((await post(`/chats/${chat.id}/permission`, { id: waitingPermissions().find((waiting) => waiting.chatId === chat.id).id, answer })).status).toBe(200);
            }
            return { events: await pending, asked };
        };

        const once = await turn('once');
        expect(once.asked).toBe(true);
        expect(once.events.find((event) => event.type === 'permission')).toMatchObject({ tool: 'Notes: write_page', input: '{"text":"hello"}' });
        expect(called).toEqual([{ name: 'write_page', arguments: { text: 'hello' } }]);

        called.length = 0;
        const refused = await turn('no');
        expect(called).toEqual([]);
        expect(toolTurns(state.chatCalls[1])[0].content).toBe('Mollama did not run Notes: write_page: it asked whether Notes: write_page may change things, and Refuse was chosen.\n\nDo not try another way to do the same thing; say that it was not done.');
        expect(refused.events.find((event) => event.type === 'toolFailed')).toMatchObject({ failed: 'declined' });

        await turn('always');
        expect(called.length).toBe(1);
        const after = await turn(null);
        expect(after.events.some((event) => event.type === 'permission')).toBe(false);
        expect(called.length).toBe(2);
        expect(waitingPermissions()).toEqual([]);
    });

    test('only the person whose chat it is can answer, and a question that is not waiting cannot be answered', async () => {
        const server = await addServer();
        const chat = await newChat({ tools: [server.id] });
        state.toolPlan = [[['notes_write_page', { text: 'hello' }]]];
        const pending = send(chat.id, 'save this');
        expect(await until(() => waitingPermissions().length > 0)).toBe(true);
        const { id } = waitingPermissions()[0];
        expect((await post(`/chats/${chat.id}/permission`, { id: 'abcdef123456', answer: 'once' })).status).toBe(404);
        expect((await post(`/chats/${chat.id}/permission`, { id, answer: 'maybe' })).status).toBe(400);
        expect((await post(`/chats/${chat.id}/permission`, { id, answer: 'no' })).status).toBe(200);
        await pending;
        expect((await post(`/chats/${chat.id}/permission`, { id, answer: 'once' })).status).toBe(404);
        expect(called).toEqual([]);
    });

    test('a tool server that is not ready, or belongs to someone else, gives a chat no tools', async () => {
        const server = await addServer();
        await ToolServer.updateOne({ _id: server.id }, { health: 'unreachable' });
        const chat = await newChat({ tools: [server.id] });
        await send(chat.id);
        expect(state.chatCalls[0].tools).toBeUndefined();

        await ToolServer.updateOne({ _id: server.id }, { health: 'healthy' });
        signOut();
        await testStartup.loginAsUser('creator');
        resetState();
        const theirs = await newChat({ tools: [server.id, 'calculator'] });
        await send(theirs.id);
        expect(state.chatCalls[0].tools).toBeUndefined();
    });
});


describe('Cloud models', () => {
    const any = { validateStatus: () => true };
    const kept = {};
    const asked = [];
    const json = (body, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
    const stream = (events) => new Response(new ReadableStream({
        start(controller) {
            for (const event of events) controller.enqueue(new TextEncoder().encode(`data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`));
            controller.close();
        }
    }), { status: 200, headers: { 'Content-Type': 'text/event-stream' } });
    const MODELS = [
        { model_name: 'zai-org/GLM-5.2', display_name: 'GLM 5.2', supported_context_len: 131072, input_modalities: ['text'], output_modalities: ['text'], tool_call_supported: true, available_for_inference: true, input_token_cost_per_m: 1, output_token_cost_per_m: 2 },
        { model_name: 'moonshotai/Kimi-K2.5', display_name: 'Kimi K2.5', supported_context_len: 262144, input_modalities: ['text', 'image'], output_modalities: ['text'], tool_call_supported: false, available_for_inference: true, input_token_cost_per_m: 0.5, output_token_cost_per_m: 2.5 },
        { model_name: 'black-forest-labs/FLUX', input_modalities: ['text'], output_modalities: ['image'], available_for_inference: true, input_token_cost_per_m: 0, output_token_cost_per_m: 0 }
    ];
    // Stands in for the Cloud service: a million tokens read and half a million written per answer, priced by the list.
    const service = async (address, init = {}) => {
        const url = new URL(address);
        const body = init.body ? JSON.parse(init.body) : null;
        const headers = new Headers(init.headers || {});
        asked.push({ host: url.host, path: url.pathname + url.search, key: headers.get('api_key') || '', bearer: headers.get('authorization') || '', body });
        if (url.pathname.endsWith('/base_models')) return json({ models: MODELS, status: 'success' });
        if (url.pathname.endsWith('/chat/completions')) {
            if (!body.stream) return json({ choices: [{ message: { content: 'A short summary.' } }], usage: { prompt_tokens: 1000, completion_tokens: 100 } });
            return stream([{ choices: [{ delta: { content: 'Hello from Cloud.' } }] }, { choices: [{ delta: {}, finish_reason: 'stop' }] }, { choices: [], usage: { prompt_tokens: 1000000, completion_tokens: 500000 } }, '[DONE]']);
        }
        return json({ error: 'not found' }, 404);
    };
    const providers = async () => (await client.get('/api/v1/providers', any)).data;
    const send = async (chatId) => {
        const sent = await client.client.post(`/api/v1/chats/${chatId}/messages`, { content: 'Say hello' }, { responseType: 'text', validateStatus: () => true });
        const text = typeof sent.data === 'string' ? sent.data : JSON.stringify(sent.data);
        return text.trim().split('\n').map((line) => JSON.parse(line));
    };

    beforeAll(() => {
        for (const name of ['STRIPE_SECRET_KEY', 'STRIPE_WEBHOOK_SECRET', 'HYPERSTACK_API_KEY']) kept[name] = process.env[name];
        process.env.STRIPE_SECRET_KEY ||= 'sk_test_standin';
        process.env.STRIPE_WEBHOOK_SECRET ||= 'whsec_standin';
        process.env.HYPERSTACK_API_KEY = 'studio-key-0000';
        setCloudFetch(service);
        forgetCloudList();
    });
    afterAll(async () => {
        for (const [name, value] of Object.entries(kept)) {
            if (value === undefined) delete process.env[name];
            else process.env[name] = value;
        }
        setCloudFetch();
        forgetCloudList();
        await Provider.deleteMany({ kind: { $in: ['cloud', 'ollama'] } });
    });
    beforeEach(() => { asked.length = 0; });

    test('owners and admins see Cloud with its models and prices; nobody else sees it', async () => {
        await testStartup.loginAsUser('user');
        expect((await providers()).providers.some((one) => one.kind === 'cloud')).toBe(false);
        await testStartup.loginAsUser('admin');
        const cloud = (await providers()).providers.find((one) => one.kind === 'cloud');
        expect(cloud).toMatchObject({ name: 'Cloud', cloud: true, health: { state: 'healthy' } });
        // Image makers are left out; the price is the service's plus the markup, per million tokens.
        expect(cloud.priced).toEqual([
            { name: 'zai-org/GLM-5.2', title: 'GLM 5.2', contextLength: 131072, vision: false, tools: true, input: 1.3, output: 2.6 },
            { name: 'moonshotai/Kimi-K2.5', title: 'Kimi K2.5', contextLength: 262144, vision: true, tools: false, input: 0.65, output: 3.25 }
        ]);
        expect(CLOUD_RULES.markup).toBe(0.3);
        expect(asked[0]).toMatchObject({ host: 'console.hyperstack.cloud', path: '/ai/api/v1/base_models?inference=true', key: 'studio-key-0000', bearer: '' });
        expect((await providers()).suggested.some((one) => one.id === 'cloud')).toBe(false);
        // The chat's model picker gets the same prices, and a model that cannot use tools is not said to.
        const listed = (await client.client.get('/api/v1/models', { headers: { 'X-Mollama-Device': cloud.id }, validateStatus: () => true })).data.models;
        expect(listed.map((model) => [model.name, model.price, model.capabilities.includes('tools')])).toEqual([
            ['zai-org/GLM-5.2', { input: 1.3, output: 2.6 }, true],
            ['moonshotai/Kimi-K2.5', { input: 0.65, output: 3.25 }, false]
        ]);
    });

    test('a chat on a Cloud model is charged from credit for what it read and wrote, and refused once credit runs low', async () => {
        await testStartup.loginAsUser('admin');
        const cloud = (await providers()).providers.find((one) => one.kind === 'cloud');
        const start = (await balanceOf(testStartup.admin.id)).balance;
        await addCredit(testStartup.admin.id, 1000, { about: 'Cloud test credit' });
        const chat = (await client.post('/api/v1/chats', { model: 'zai-org/GLM-5.2', device: cloud.id }, any)).data.chat;
        const events = await send(chat.id);
        expect(events.filter((event) => event.type === 'token').map((event) => event.text).join('')).toBe('Hello from Cloud.');
        expect(events.find((event) => event.type === 'done')).toBeTruthy();
        const call = asked.find((one) => one.path.endsWith('/chat/completions'));
        expect(call).toMatchObject({ key: 'studio-key-0000', bearer: '' });
        // A million read at $1.30 and half a million written at $2.60: $2.60 in all.
        await expect.poll(async () => (await balanceOf(testStartup.admin.id)).balance).toBe(start + 1000 - 260);

        // Less than the least left: refused before anything is asked of the service.
        await charge(testStartup.admin.id, (await balanceOf(testStartup.admin.id)).balance - (CLOUD_RULES.least - 1), { about: 'Spent elsewhere' });
        asked.length = 0;
        const refused = await send(chat.id);
        expect(refused.find((event) => event.code) || refused[0]).toMatchObject({ code: 'CLOUD_NO_CREDIT' });
        expect(asked.some((one) => one.path.endsWith('/chat/completions'))).toBe(false);
    });

    test('Cloud can be turned off and on, and leaves the model picker while it is off or the credit is too low', async () => {
        await testStartup.loginAsUser('admin');
        await addCredit(testStartup.admin.id, 1000, { about: 'Cloud test credit' });
        const inPicker = async () => (await client.get('/api/v1/devices?with=online', any)).data.devices.some((device) => device.kind === 'cloud' && device.name === 'Cloud (online)');
        let cloud = (await providers()).providers.find((one) => one.kind === 'cloud');
        expect(cloud).toMatchObject({ on: true, credit: true });
        expect(await inPicker()).toBe(true);

        const off = await client.put(`/api/v1/providers/${cloud.id}/cloud`, { on: false }, any);
        expect(off.data.provider).toMatchObject({ on: false });
        expect(await inPicker()).toBe(false);
        const chat = (await client.post('/api/v1/chats', { model: 'zai-org/GLM-5.2', device: cloud.id }, any)).data.chat;
        asked.length = 0;
        const refused = await send(chat.id);
        expect(refused.find((event) => event.code) || refused[0]).toMatchObject({ code: 'CLOUD_OFF' });
        expect(asked.some((one) => one.path.endsWith('/chat/completions'))).toBe(false);
        expect((await client.put(`/api/v1/providers/${cloud.id}/cloud`, { on: true }, any)).data.provider).toMatchObject({ on: true });
        expect(await inPicker()).toBe(true);

        // With too little credit Cloud is marked so the Online section hides it, and the picker leaves it out.
        await charge(testStartup.admin.id, (await balanceOf(testStartup.admin.id)).balance, { about: 'Spent elsewhere' });
        cloud = (await providers()).providers.find((one) => one.kind === 'cloud');
        expect(cloud).toMatchObject({ on: true, credit: false });
        expect(await inPicker()).toBe(false);
        await testStartup.loginAsUser('user');
        expect((await client.put(`/api/v1/providers/${cloud.id}/cloud`, { on: false }, any)).status).toBe(404);
    });

    test('a chat on one of Ollama\'s old cloud models moves to the closest Cloud model', async () => {
        const names = MODELS.map((one) => ({ name: one.model_name }));
        expect(cloudMatch('kimi-k2.5:cloud', names)).toMatchObject({ name: 'moonshotai/Kimi-K2.5' });
        expect(cloudMatch('glm-5:cloud', names)).toMatchObject({ name: 'zai-org/GLM-5.2' });
        expect(cloudMatch('qwen3-coder:480b-cloud', names)).toBeNull();

        await testStartup.loginAsUser('admin');
        await addCredit(testStartup.admin.id, 1000, { about: 'Cloud test credit' });
        const old = await Provider.create({ owner: testStartup.admin.id, kind: 'ollama', name: 'Ollama', sealed: seal({ key: 'old-key-0000' }), models: [{ name: 'kimi-k2.5:cloud' }] });
        const chat = (await client.post('/api/v1/chats', { model: 'kimi-k2.5:cloud', device: String(old._id) }, any)).data.chat;
        expect((await providers()).providers.some((one) => one.kind === 'ollama')).toBe(false);
        const events = await send(chat.id);
        expect(events.find((event) => event.type === 'done')).toBeTruthy();
        const moved = (await client.get(`/api/v1/chats/${chat.id}`, any)).data.chat;
        expect(moved.model).toBe('moonshotai/Kimi-K2.5');
        expect(moved.device).toBe((await Provider.findOne({ owner: testStartup.admin.id, kind: 'cloud' })).id);
        await old.deleteOne();
    });
});

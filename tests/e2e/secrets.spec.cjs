const { randomUUID } = require('node:crypto')
const bcrypt = require('bcrypt')
const { MongoClient, ObjectId } = require('mongodb')
const { test: base, expect } = require('@playwright/test')
const { environment } = require('./environment.cjs')

// Poll admin secrets and school report secrets grant access without login:
// only the poll owner or an administrator may read them.

const Schools = `{ schools { _id reportSecret } }`
const PollBySecret = `query P($secret: String) { poll(secret: $secret) { _id secret adminSecret school { reportSecret } } }`
const PollById = `query P($_id: ObjectId) { poll(_id: $_id) { _id adminSecret school { reportSecret } } }`
const Stats = `query S($schoolSecret: String, $adminSecret: String) { stats(schoolSecret: $schoolSecret, adminSecret: $adminSecret) }`

async function gql(request, query, variables = {}) {
    const response = await request.post('/api/graphql', { data: { query, variables } })
    expect(response.ok()).toBe(true)
    const body = await response.json()
    expect(body.errors).toBeUndefined()
    return body.data
}

const test = base.extend({
    fixture: async ({ browser }, use) => {
        const client = new MongoClient(environment().uri)
        const db = client.db()
        const schoolId = new ObjectId()
        const users = {}
        const contexts = []
        const password = 'secrets-test-password'
        const hash = await bcrypt.hash(password, 4)
        const now = new Date()
        const polls = {}
        try {
            for (const role of ['admin', 'teacher', 'other']) {
                const user = {
                    _id: new ObjectId(), username: `${role}_${randomUUID().slice(0, 12).replaceAll('-', '')}`,
                    email: `${role}-${randomUUID()}@example.test`, emailVerified: true,
                    name: `E2E ${role}`, isAdmin: role === 'admin', isTeacher: role !== 'admin',
                    createdAt: now, updatedAt: now,
                }
                users[role] = user
                await db.collection('users').insertOne(user)
                await db.collection('account').insertOne({
                    userId: user._id, accountId: user._id.toString(), providerId: 'credential', password: hash,
                    createdAt: now, updatedAt: now,
                })
            }
            await db.collection('schools').insertOne({
                _id: schoolId, name: 'Scuola segreti E2E', city: 'Udine', type: 'first', reportSecret: `school-${randomUUID()}`,
            })
            for (const owner of ['teacher', 'other']) {
                const poll = {
                    _id: new ObjectId(), school_id: schoolId, createdBy: users[owner]._id,
                    secret: `student-${randomUUID()}`, adminSecret: `admin-${randomUUID()}`,
                    year: '3', class: 'A', form: 'full', closed: true, createdAt: now, date: now,
                }
                polls[owner] = poll
                await db.collection('polls').insertOne(poll)
                await db.collection('entries').insertOne({ pollId: poll._id, lang: 'it', createdAt: now, answers: {} })
            }
            async function login(role) {
                const context = await browser.newContext({ baseURL: environment().baseURL })
                contexts.push(context)
                let result
                for (let attempt = 0; attempt < 3; attempt++) {
                    result = await context.request.post('/api/auth/sign-in/username', {
                        headers: { origin: environment().baseURL }, data: { username: users[role].username, password },
                    })
                    if (result.status() !== 429) break
                    const delay = Math.max(1, Math.min(60, Number(result.headers()['x-retry-after']) || Number(result.headers()['retry-after']) || 11))
                    await new Promise(resolve => setTimeout(resolve, delay * 1000))
                }
                expect(result.ok(), await result.text()).toBe(true)
                return context
            }
            const school = await db.collection('schools').findOne({ _id: schoolId })
            await use({ school, polls, login })
        } finally {
            await Promise.all(contexts.map(context => context.close()))
            const ids = Object.values(users).map(user => user._id)
            const pollIds = Object.values(polls).map(poll => poll._id)
            await db.collection('entries').deleteMany({ pollId: { $in: pollIds } })
            await db.collection('polls').deleteMany({ _id: { $in: pollIds } })
            await db.collection('schools').deleteOne({ _id: schoolId })
            await db.collection('account').deleteMany({ userId: { $in: ids } })
            await db.collection('session').deleteMany({ userId: { $in: [...ids, ...ids.map(id => id.toString())] } })
            await db.collection('users').deleteMany({ _id: { $in: ids } })
            await client.close()
        }
    },
})

function expectNoSecrets(stats) {
    expect(stats.entriesCount).toBeGreaterThan(0)
    for (const poll of stats.polls) {
        expect(poll.secret).toBeUndefined()
        expect(poll.adminSecret).toBeUndefined()
        expect(poll.school?.reportSecret).toBeUndefined()
    }
    for (const school of stats.schools) expect(school.reportSecret).toBeUndefined()
}

test('anonymous visitors never read admin or report secrets', async ({ request, fixture }) => {
    const { school, polls } = fixture
    const { schools } = await gql(request, Schools)
    expect(schools.find(s => s._id === school._id.toString()).reportSecret).toBeNull()

    // The student link must not reveal the admin link or the school report link
    const { poll } = await gql(request, PollBySecret, { secret: polls.teacher.secret })
    expect(poll.secret).toBe(polls.teacher.secret)
    expect(poll.adminSecret).toBeNull()
    expect(poll.school.reportSecret).toBeNull()

    // Secret links still give access to the statistics, without leaking other secrets
    expectNoSecrets((await gql(request, Stats, { schoolSecret: school.reportSecret })).stats)
    expectNoSecrets((await gql(request, Stats, { adminSecret: polls.teacher.adminSecret })).stats)
})

test('only the owner or an administrator reads the admin secret', async ({ fixture }) => {
    const { school, polls, login } = fixture

    const teacher = await login('teacher')
    const own = (await gql(teacher.request, PollById, { _id: polls.teacher._id.toString() })).poll
    expect(own.adminSecret).toBe(polls.teacher.adminSecret)
    expect(own.school.reportSecret).toBeNull()
    const foreign = (await gql(teacher.request, PollBySecret, { secret: polls.other.secret })).poll
    expect(foreign.adminSecret).toBeNull()
    const teacherSchools = (await gql(teacher.request, Schools)).schools
    expect(teacherSchools.find(s => s._id === school._id.toString()).reportSecret).toBeNull()

    const admin = await login('admin')
    const adminPoll = (await gql(admin.request, PollById, { _id: polls.other._id.toString() })).poll
    expect(adminPoll.adminSecret).toBe(polls.other.adminSecret)
    expect(adminPoll.school.reportSecret).toBe(school.reportSecret)
    const adminSchools = (await gql(admin.request, Schools)).schools
    expect(adminSchools.find(s => s._id === school._id.toString()).reportSecret).toBe(school.reportSecret)
})

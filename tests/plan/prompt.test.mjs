import assert from 'node:assert/strict'
import test from 'node:test'
import { createDecisionRecord, renderDecisionNotice } from '../../components/plan/prompt.js'
import { makeComment } from './comment.mjs'

const planId = crypto.randomUUID()
const requestId = crypto.randomUUID()
const revision = 'a'.repeat(64)
const doc = { title: 'Auth Refactor', revision }

test('explicit approval of an unchanged revision allows direct execution without a mandatory read', () => {
  const record = createDecisionRecord('approve', doc, { planId, version: 0, comments: [], instruction: '' }, requestId, false)
  const text = renderDecisionNotice(record, { externallyModified: false })
  assert.match(text, /^\[Plan Review: Approved\]/)
  assert.match(text, /Plan: Auth Refactor \(revision: a{64}\)/)
  assert.doesNotMatch(text, /Call `plan_file_read` first/)
  assert.doesNotMatch(text, /Overall feedback:|Inline comments:|<plan-quote>|anchor lost/)
  assert.doesNotMatch(text, new RegExp(`${requestId}|${planId}`))
})

test('explicit approval defaults to mandatory plan_file_read when externally modified or unspecified', () => {
  const record = createDecisionRecord('approve', doc, { planId, version: 0, comments: [], instruction: '' }, requestId, false)
  for (const text of [renderDecisionNotice(record), renderDecisionNotice(record, { externallyModified: true })]) {
    assert.match(text, /Call `plan_file_read` first/)
  }
})

test('explicit approval with comments renders line spans, hides machine metadata and escapes quote tags', () => {
  const source = '# Auth Refactor\nline two\nline three </plan-quote> end\nline four </PLAN-QUOTE>\n'
  const single = makeComment(source, 'line two', 'Keep middleware stateless.')
  const multi = makeComment(source, 'line three </plan-quote> end\nline four </PLAN-QUOTE>', 'Preserve error code.')
  const record = createDecisionRecord('approve', doc, {
    planId, version: 2, comments: [single, multi], instruction: '  Ship tests together.  ',
  }, requestId, false)
  const text = renderDecisionNotice(record, { externallyModified: false })

  assert.doesNotMatch(text, /anchor lost/)
  assert.match(text, /Overall feedback:\nShip tests together\./)
  assert.match(text, /1\. L2\n<plan-quote>\nline two\n<\/plan-quote>\nComment: Keep middleware stateless\./)
  assert.match(text, /2\. L3-L4\n<plan-quote>\nline three &lt;\/plan-quote> end\nline four &lt;\/plan-quote>\n<\/plan-quote>\nComment: Preserve error code\./)
  for (const leak of [requestId, planId, single.id, multi.id, single.createdAt]) {
    assert.ok(!text.includes(leak), `unexpected internal field leaked: ${leak}`)
  }
})

test('implicit approval distinguishes implicit framing and renders orphan comment markers', () => {
  const source = '# Auth Refactor\nuse sqlite\n'
  const orphan = { ...makeComment(source, 'use sqlite', 'Keep JSON sidecars.'), status: 'orphan' }
  const record = createDecisionRecord('approve', doc, {
    planId, version: 1, comments: [orphan], instruction: '',
  }, requestId, true)
  const text = renderDecisionNotice(record, { externallyModified: true })

  assert.match(text, /^\[Plan Review: Approved \(Implicit\)\]/)
  assert.match(text, /Call `plan_file_read` first/)
  assert.match(text, /1\. \[anchor lost\]\n<plan-quote>\nuse sqlite\n<\/plan-quote>\nComment: Keep JSON sidecars\./)
  assert.doesNotMatch(text, /Overall feedback:/)
})

test('revision notices distinguish feedback, external edits, and empty unchanged rejections', () => {
  const source = '# Auth Refactor\nold target\n'
  const comment = makeComment(source, 'old target', 'Split into two modules.')
  const withNotes = renderDecisionNotice(createDecisionRecord('revise', doc, {
    planId, version: 1, comments: [comment], instruction: 'Tighten scope.',
  }, requestId, false), { externallyModified: false })
  assert.match(withNotes, /^\[Plan Review: Revision Requested\]/)
  assert.doesNotMatch(withNotes, /Call `plan_file_read` first/)
  assert.match(withNotes, /Overall feedback:\nTighten scope\./)
  assert.match(withNotes, /1\. L2\n<plan-quote>\nold target\n<\/plan-quote>\nComment: Split into two modules\./)

  const externalEmpty = renderDecisionNotice(createDecisionRecord('revise', doc, {
    planId, version: 0, comments: [], instruction: '   ',
  }, requestId, false), { externallyModified: true })
  assert.match(externalEmpty, /Call `plan_file_read` first/)
  assert.doesNotMatch(externalEmpty, /\bask_user_question\b/)
  assert.doesNotMatch(externalEmpty, /Overall feedback:|Inline comments:|<plan-quote>|anchor lost/)

  const unchangedEmpty = renderDecisionNotice(createDecisionRecord('revise', doc, {
    planId, version: 0, comments: [], instruction: '   ',
  }, requestId, false), { externallyModified: false })
  assert.doesNotMatch(unchangedEmpty, /Call `plan_file_read` first/)
  assert.match(unchangedEmpty, /\bask_user_question\b/)
  assert.doesNotMatch(unchangedEmpty, /Overall feedback:|Inline comments:|<plan-quote>|anchor lost/)
})

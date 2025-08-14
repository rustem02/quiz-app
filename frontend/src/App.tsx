import React, { useEffect, useMemo, useRef, useState } from 'react'


export type Question = {
  id: number
  body: string
  options: string[]
  correctIndex: number
}

type Answer = { questionId: number; selectedIndex: number }

type AttemptState = {
  answers: Answer[]
  remainingSec: number
  finished: boolean
  updatedAt?: string
}


const API_BASE = (import.meta.env.VITE_API_BASE as string) || 'http://localhost:8000'
const SAVE_INTERVAL_MS = 5000
const CHANGE_DEBOUNCE_MS = 500
const QUIZ_DURATION_SEC = 60
const ATTEMPT_KEY = 'quiz_attempt_id'
const deadlineKey = (attemptId: string) => `quiz_deadline_${attemptId}`


const genId = () => (crypto?.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2))

const getAttemptId = () => {
  let id = localStorage.getItem(ATTEMPT_KEY)
  if (!id) {
    id = genId()
    localStorage.setItem(ATTEMPT_KEY, id)
  }
  return id
}

const answersMapFromArray = (arr: Answer[]): Record<number, number> => {
  const m: Record<number, number> = {}
  for (const a of arr) m[a.questionId] = a.selectedIndex
  return m
}

const answersArrayFromMap = (m: Record<number, number>): Answer[] =>
  Object.entries(m).map(([qid, idx]) => ({ questionId: Number(qid), selectedIndex: idx as unknown as number }))


async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_BASE}${path}`, {
    headers: { 'Content-Type': 'application/json' },
    ...init,
  })
  if (!res.ok) throw new Error(`${res.status} ${res.statusText}`)
  return res.json()
}

const fetchQuiz = () => api<Question[]>('/api/quiz')
const fetchAttempt = (attemptId: string) => api<AttemptState>(`/api/attempt/${attemptId}`)
const postSave = (payload: { attemptId: string; answers: Answer[]; remainingSec: number }) =>
  api<{ ok: boolean }>(`/api/attempt/save`, { method: 'POST', body: JSON.stringify(payload) })
const postFinish = (attemptId: string) => api<{ ok: boolean }>(`/api/attempt/finish`, { method: 'POST', body: JSON.stringify({ attemptId }) })


export default function App() {
  const attemptId = useMemo(getAttemptId, [])

  const [questions, setQuestions] = useState<Question[] | null>(null)
  const [answers, setAnswers] = useState<Record<number, number>>({})
  const [remainingSec, setRemainingSec] = useState<number>(QUIZ_DURATION_SEC)
  const [finished, setFinished] = useState(false)

  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  const [saveState, setSaveState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const [hydrated, setHydrated] = useState(false)

  const debTimer = useRef<number | null>(null)
  const saveLock = useRef(false)
  const finishCalled = useRef(false)
  const justHydrated = useRef(false)


  const loadAll = async () => {
    setLoading(true)
    setError(null)
    try {
      const [qs, state] = await Promise.all([fetchQuiz(), fetchAttempt(attemptId)])
      setQuestions(qs)
      const restoredAnswersMap = answersMapFromArray(state.answers || [])
      const now = Date.now()
      let rem = typeof state.remainingSec === 'number' ? state.remainingSec : QUIZ_DURATION_SEC

      const isServerEmpty =
        !state.finished &&
        (!state.updatedAt) &&
        ((state as any).answers?.length ?? 0) === 0 &&
        (typeof state.remainingSec !== 'number' || state.remainingSec === QUIZ_DURATION_SEC)

      if (!isServerEmpty && state.updatedAt) {
        const raw = state.updatedAt as string
        const iso = /Z$/.test(raw) ? raw : raw + 'Z'
        const updatedMs = new Date(iso).getTime()
        const delta = Math.floor((now - updatedMs) / 1000)
        rem = Math.max(0, rem - Math.max(0, delta))
      }

      if (isServerEmpty) {
        setAnswers({})
        rem = QUIZ_DURATION_SEC
      } else {
        setAnswers(restoredAnswersMap)
      }

      localStorage.setItem(deadlineKey(attemptId), String(now + rem * 1000))
      setRemainingSec(rem)
      setFinished(!!state.finished)
      setHydrated(true)
      justHydrated.current = true
    } catch (e: any) {
      setError(e.message || 'Ошибка загрузки')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { loadAll() }, [])


  useEffect(() => {
    if (!hydrated) return
    if (finished) return
    if (remainingSec <= 0) return
    const id = window.setInterval(() => {
      setRemainingSec(prev => {
        const next = prev <= 1 ? 0 : prev - 1
        localStorage.setItem(deadlineKey(attemptId), String(Date.now() + next * 1000))
        return next
      })
    }, 1000)
    return () => clearInterval(id)
  }, [remainingSec, finished, attemptId, hydrated])


  useEffect(() => {
    if (!finished && remainingSec === 0 && !finishCalled.current) {
      finishCalled.current = true
      localStorage.removeItem(deadlineKey(attemptId))
      postFinish(attemptId).catch(() => {}).finally(() => setFinished(true))
    }
  }, [remainingSec, finished, attemptId])


  const doSave = async () => {
    if (saveLock.current) return
    saveLock.current = true
    setSaveState('saving')
    try {
      await postSave({
        attemptId,
        answers: answersArrayFromMap(answers),
        remainingSec,
      })
      setSaveState('saved')
    } catch (e) {
      setSaveState('error')
    } finally {
      saveLock.current = false
    }
  }


  useEffect(() => {
    if (!hydrated) return
    if (finished) return
    if (justHydrated.current) { justHydrated.current = false; return }
    if (debTimer.current) window.clearTimeout(debTimer.current)
    debTimer.current = window.setTimeout(() => { doSave() }, CHANGE_DEBOUNCE_MS) as unknown as number
    return () => { if (debTimer.current) window.clearTimeout(debTimer.current) }
  }, [answers, hydrated, finished])

  // Periodic save every 5s
  useEffect(() => {
    if (!hydrated) return
    if (finished) return
    const id = window.setInterval(() => { doSave() }, SAVE_INTERVAL_MS)
    return () => clearInterval(id)
  }, [answers, remainingSec, finished, hydrated])

  const onSelect = (qId: number, idx: number) => {
    if (finished || remainingSec === 0) return
    setAnswers(prev => ({ ...prev, [qId]: idx }))
  }

  const onRetry = () => loadAll()
  const onFinishNow = async () => {
    if (finished) return
    setRemainingSec(0)
    localStorage.removeItem(deadlineKey(attemptId))
    try { await postFinish(attemptId) } catch {}
    setFinished(true)
  }

  const selectedCount = Object.keys(answers).length

  if (loading) {
    return (
      <div className="container center">
        <div className="spinner" /> Загрузка...
      </div>
    )
  }

  if (error) {
    return (
      <div className="container center">
        <p>⚠️ {error}</p>
        <button className="btn" onClick={onRetry}>Повторить</button>
      </div>
    )
  }

  const fmt = (s: number) => `00:${String(s).padStart(2,'0')}`

  return (
    <div className="container">
      <div className="panel">
        <h2 style={{margin:0}}>Мини‑квиз</h2>
        <div style={{display:'flex', gap:8, alignItems:'center'}}>
          <span className="timer" title="Обратный отсчёт">{fmt(remainingSec)}</span>
          <span className={`badge ${saveState==='saved' ? 'saved' : saveState==='saving' ? 'saving' : saveState==='error' ? 'error' : ''}`}>
            {saveState==='saving' ? 'Сохраняем…' : saveState==='saved' ? 'Сохранено' : saveState==='error' ? 'Ошибка сохранения' : 'Готово'}
          </span>
        </div>
      </div>

      {questions!.map((q) => {
        const sel = answers[q.id]
        return (
          <div key={q.id} className="card">
            <div className="qbody">{q.id}. {q.body}</div>
            <div className="options" role="radiogroup" aria-label={`Вопрос ${q.id}`}>
              {q.options.map((opt, idx) => (
                <button
                  key={idx}
                  className="opt"
                  role="radio"
                  aria-checked={sel === idx}
                  onClick={() => onSelect(q.id, idx)}
                  disabled={finished || remainingSec === 0}
                >
                  {String.fromCharCode(65 + idx)}. {opt}
                </button>
              ))}
            </div>
          </div>
        )
      })}

      <div className="footer">
        {finished || remainingSec === 0 ? (
          <div>Квиз завершён. Отмечено: <b>{selectedCount}/{questions!.length}</b></div>
        ) : (
          <div>Отмечено: <b>{selectedCount}/{questions!.length}</b></div>
        )}
        {!finished && remainingSec > 0 && (
          <button className="btn" onClick={onFinishNow}>Завершить сейчас</button>
        )}
      </div>
    </div>
  )
}
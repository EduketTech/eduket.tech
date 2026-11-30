/**
 * AIMentor.jsx — Dynamic AI Academic Mentor
 * ─────────────────────────────────────────────────────────────────────────────
 * Drop this component into your ExamPage or StudentDashboard wherever
 * the chat currently lives.
 *
 * Props:
 *   studentId    — student identifier (for avatar initial)
 *   examResults  — array of the student's exam attempt documents from Firestore
 *                  Each should have: { examId, title, subject, score, total,
 *                    percentage, conceptGaps, feedback, uploadedAt }
 *   apiUrl       — your Flask backend URL (import.meta.env.VITE_API_URL)
 *   authToken    — Firebase ID token for the Authorization header
 */

import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { Sparkles, Trash2, ChevronDown, Bot, Send } from 'lucide-react';

// ── Helpers ──────────────────────────────────────────────────────────────────

function normalizeGrade(val) {
    return String(val || '')
        .toLowerCase()
        .replace(/grade|gr\.?/gi, '')
        .trim();
}

function formatDate(raw) {
    if (!raw) return '—';
    const d = raw?.toDate ? raw.toDate() : new Date(raw);
    if (Number.isNaN(d.getTime())) return '—';
    return d.toLocaleDateString('en-ZA', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
    });
}

function getGrade(pct) {
    const score = Number(pct ?? 0);
    if (score >= 80) return { label: 'Level 7 (A)', color: 'text-emerald-400' };
    if (score >= 70) return { label: 'Level 6 (B)', color: 'text-emerald-300' };
    if (score >= 60) return { label: 'Level 5 (C)', color: 'text-sky-400' };
    if (score >= 50) return { label: 'Level 4 (D)', color: 'text-indigo-400' };
    if (score >= 40) return { label: 'Level 3 (E)', color: 'text-amber-400' };
    if (score >= 30) return { label: 'Level 2 (F)', color: 'text-orange-400' };
    return { label: 'Level 1 (FF)', color: 'text-red-400' };
}

function buildPrompts(result) {
    if (!result) {
        return [
            'How can I improve my overall exam average?',
            'Create a 7-day revision plan for my subjects',
            'What study habits help best with exam time management?',
            'Help me review key concepts I struggled with',
        ];
    }
    const subject = result.subject || 'this subject';
    const gaps = Array.isArray(result.conceptGaps) ? result.conceptGaps : [];
    const topGap = gaps[0];

    return [
        topGap
            ? `Explain "${topGap}" in ${subject} step by step`
            : `Break down my weakest areas in ${subject}`,
        `Give me 3 practice questions for ${subject}`,
        `How do I move from ${result.percentage ?? 0}% to 80%+ in ${subject}?`,
        `Summarize key exam tips for ${result.title || subject}`,
    ];
}

// ── Component ────────────────────────────────────────────────────────────────

export function AIMentor({
    studentId,
    examResults = [],
    apiUrl,
    authToken,
    selectedStudent = null,
    studentSubjects = [],
    currentGrade = '',
}) {
    const [selectedResult, setSelectedResult] = useState(null);
    const [dropdownOpen, setDropdownOpen] = useState(false);
    const [chatHistory, setChatHistory] = useState([]);
    const [agentQ, setAgentQ] = useState('');
    const [isTyping, setIsTyping] = useState(false);

    const chatScrollRef = useRef(null);
    const inputRef = useRef(null);
    const dropdownRef = useRef(null);

    // Sort results newest first
    const sortedResults = useMemo(() => {
        return [...(Array.isArray(examResults) ? examResults : [])].sort((a, b) => {
            const dateA = a.uploadedAt?.toDate ? a.uploadedAt.toDate() : new Date(a.uploadedAt || 0);
            const dateB = b.uploadedAt?.toDate ? b.uploadedAt.toDate() : new Date(b.uploadedAt || 0);
            return dateB - dateA;
        });
    }, [examResults]);

    // Filter results strictly by student's current grade and enrolled subjects
    const filteredResults = useMemo(() => {
        const rawSubjects = selectedStudent?.subjects || studentSubjects || [];
        const normalizedSubjects = (Array.isArray(rawSubjects) ? rawSubjects : [])
            .map((s) => String(s || '').trim().toLowerCase())
            .filter(Boolean);

        const targetGrade = normalizeGrade(
            selectedStudent?.grade || currentGrade || ''
        );

        return sortedResults.filter((result) => {
            const resultGrade = normalizeGrade(result.grade || result.gradeLevel || '');
            const resultSubject = String(result.subject || '').trim().toLowerCase();

            // Require matching grade whenever student's current grade is known
            const matchesGrade = !targetGrade || resultGrade === targetGrade;

            // Require matching subject whenever student's enrolled subjects are known
            const matchesSubject =
                normalizedSubjects.length === 0 ||
                !resultSubject ||
                normalizedSubjects.includes(resultSubject);

            return matchesGrade && matchesSubject;
        });
    }, [sortedResults, selectedStudent, studentSubjects, currentGrade]);

    // Keep selectedResult in sync with filteredResults
    useEffect(() => {
        if (filteredResults.length === 0) {
            setSelectedResult(null);
            return;
        }

        const stillValid =
            selectedResult &&
            filteredResults.some(
                (r) => (r.examId || r.id) === (selectedResult.examId || selectedResult.id)
            );

        if (!stillValid) {
            setSelectedResult(filteredResults[0]);
        }
    }, [filteredResults, selectedResult]);

    // Auto-scroll to bottom of chat
    useEffect(() => {
        if (chatScrollRef.current) {
            chatScrollRef.current.scrollTop = chatScrollRef.current.scrollHeight;
        }
    }, [chatHistory, isTyping]);

    // Close dropdown on outside click
    useEffect(() => {
        const fn = (e) => {
            if (dropdownRef.current && !dropdownRef.current.contains(e.target)) {
                setDropdownOpen(false);
            }
        };
        document.addEventListener('mousedown', fn);
        return () => document.removeEventListener('mousedown', fn);
    }, []);

    // Reset chat when exam selection changes
    const handleSelectResult = (result) => {
        setSelectedResult(result);
        setDropdownOpen(false);
        setChatHistory([]);
        setAgentQ('');
    };

    // Send message to Flask /agent-chat
    const sendMessage = useCallback(async (question) => {
        const q = (question || agentQ).trim();
        if (!q || isTyping) return;

        const userMsg = { role: 'user', content: q };
        setChatHistory((prev) => [...prev, userMsg]);
        setAgentQ('');
        setIsTyping(true);

        try {
            const res = await fetch(`${apiUrl}/agent-chat`, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'Authorization': `Bearer ${authToken}`,
                },
                body: JSON.stringify({
                    student_id: studentId || selectedStudent?.uid || '',
                    message: q,
                    history: chatHistory,

                    learningProfile: selectedResult ? {
                        subjects: [selectedResult.subject || 'General'],
                        overallAverage: selectedResult.percentage ?? 0,
                        weakAreas: (selectedResult.conceptGaps || []).map((gap) => ({
                            key: gap,
                            question: gap,
                            timesWrong: 1,
                            count: 1,
                        })),
                    } : {
                        subjects: [...new Set(filteredResults.map((r) => r.subject).filter(Boolean))],
                        overallAverage: filteredResults.length
                            ? Math.round(
                                filteredResults.reduce((sum, r) => sum + (r.percentage ?? 0), 0)
                                / filteredResults.length
                            )
                            : 0,
                        weakAreas: filteredResults
                            .flatMap((r) => r.conceptGaps || [])
                            .filter(Boolean)
                            .slice(0, 8)
                            .map((gap) => ({ key: gap, question: gap, timesWrong: 1 })),
                    },

                    latestAttempt: selectedResult ? {
                        examTitle: selectedResult.title || selectedResult.subject || 'Exam',
                        subject: selectedResult.subject || '',
                        percentage: selectedResult.percentage ?? 0,
                        score: selectedResult.score ?? 0,
                        total: selectedResult.total ?? 0,
                        markedResults: (selectedResult.markedResults || []).slice(0, 10).map((r) => ({
                            question_number: r.question_number || r.questionNumber || '',
                            status: r.status || '',
                            question: (r.question || r.text || r.questionText || '').slice(0, 100),
                        })),
                    } : (filteredResults[0] ? {
                        examTitle: filteredResults[0].title || 'Most recent exam',
                        percentage: filteredResults[0].percentage ?? 0,
                        markedResults: [],
                    } : {}),
                }),
            });

            const raw = await res.text();

            if (!raw || !raw.trim()) {
                throw new Error(`Empty response from server (HTTP ${res.status})`);
            }

            let data;
            try {
                data = JSON.parse(raw);
            } catch {
                console.error('[AIMentor] Non-JSON response:', raw.slice(0, 200));
                throw new Error(`Server returned unexpected format (HTTP ${res.status})`);
            }

            if (!res.ok) {
                throw new Error(data?.error || data?.message || `Server error ${res.status}`);
            }

            const reply = data.response
                || data.reply
                || data.message
                || data.answer
                || 'I could not generate a response. Please try again.';

            setChatHistory((prev) => [...prev, { role: 'assistant', content: reply }]);
        } catch (err) {
            console.error('[AIMentor]', err.message);
            setChatHistory((prev) => [
                ...prev,
                {
                    role: 'assistant',
                    content: err.message.includes('Empty response')
                        ? 'The AI server returned no response. It may be waking up — please try again in 30 seconds.'
                        : err.message.includes('fetch')
                            ? 'Connection error. Please check your internet and try again.'
                            : `Something went wrong: ${err.message}`,
                },
            ]);
        } finally {
            setIsTyping(false);
            inputRef.current?.focus();
        }
    }, [agentQ, chatHistory, selectedResult, filteredResults, apiUrl, authToken, studentId, selectedStudent, isTyping]);

    const handleKeyDown = (e) => {
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            sendMessage();
        }
    };

    const prompts = buildPrompts(selectedResult);
    const pct = selectedResult?.percentage ?? null;
    const grade = pct !== null ? getGrade(pct) : null;
    const hasMultiple = filteredResults.length > 1;
    const activeGradeLabel = selectedStudent?.grade || currentGrade || '';

    return (
        <div
            className="flex flex-col h-full bg-gradient-to-b from-slate-900 to-slate-800
                 rounded-2xl overflow-hidden border border-white/10"
        >
            {/* ── Header ─────────────────────────────────────────────────── */}
            <div
                className="flex items-center justify-between px-4 pt-4 pb-3
                   border-b border-white/10"
            >
                <div className="flex items-center gap-2">
                    <div
                        className="w-8 h-8 rounded-xl bg-indigo-600 flex items-center
                       justify-center flex-shrink-0"
                    >
                        <Sparkles size={15} className="text-white" />
                    </div>
                    <div>
                        <h3 className="font-black text-white text-sm">AI Academic Mentor</h3>
                        <p className="text-[10px] uppercase tracking-wider text-slate-400">
                            Personalised Coaching Based On Your Results
                        </p>
                    </div>
                </div>

                {chatHistory.length > 0 && (
                    <button
                        type="button"
                        onClick={() => setChatHistory([])}
                        className="flex items-center gap-1 text-[10px] text-slate-400
                       hover:text-red-400 transition-colors px-2 py-1 rounded
                       border border-white/10 hover:border-red-400"
                    >
                        <Trash2 size={11} /> Clear
                    </button>
                )}
            </div>

            {/* ── Exam selector ───────────────────────────────────────────── */}
            <div className="px-4 py-3 border-b border-white/10">
                <p className="text-[10px] font-black uppercase tracking-widest text-slate-500 mb-2">
                    {filteredResults.length === 0
                        ? `Exams${activeGradeLabel ? ` (${activeGradeLabel})` : ''}`
                        : hasMultiple
                            ? 'Select exam to focus on'
                            : 'Focused on'}
                </p>

                {filteredResults.length === 0 ? (
                    <div className="px-3 py-2.5 rounded-xl bg-white/5 border border-white/10 text-xs text-slate-400">
                        No exams available for {activeGradeLabel || 'your current grade'} and subjects yet.
                    </div>
                ) : hasMultiple ? (
                    /* Dropdown — multiple matching results */
                    <div className="relative" ref={dropdownRef}>
                        <button
                            type="button"
                            onClick={() => setDropdownOpen((v) => !v)}
                            className="w-full flex items-center justify-between gap-2
                         bg-white/5 hover:bg-white/10 border border-white/10
                         hover:border-indigo-500 rounded-xl px-3 py-2.5
                         transition-all text-left"
                        >
                            {selectedResult ? (
                                <div className="flex items-center gap-3 min-w-0">
                                    <div className="min-w-0 flex-1">
                                        <p className="text-xs font-bold text-white truncate">
                                            {selectedResult.title || selectedResult.subject}
                                        </p>
                                        <p className="text-[10px] text-slate-400">
                                            {selectedResult.subject}
                                            {selectedResult.grade ? ` · ${selectedResult.grade}` : ''} ·{' '}
                                            {formatDate(selectedResult.uploadedAt)}
                                        </p>
                                    </div>
                                    {pct !== null && grade && (
                                        <span className={`text-xs font-black flex-shrink-0 ${grade.color}`}>
                                            {pct}%
                                        </span>
                                    )}
                                </div>
                            ) : (
                                <span className="text-xs text-slate-400">Choose an exam...</span>
                            )}
                            <ChevronDown
                                size={14}
                                className={`text-slate-400 flex-shrink-0 transition-transform
                            ${dropdownOpen ? 'rotate-180' : ''}`}
                            />
                        </button>

                        {dropdownOpen && (
                            <div
                                className="absolute top-full left-0 right-0 mt-1 z-50
                           bg-slate-900 border border-white/10 rounded-xl
                           shadow-2xl overflow-hidden max-h-72 overflow-y-auto
                           animate-in fade-in zoom-in-95 duration-150"
                            >
                                {filteredResults.map((result, i) => {
                                    const rPct = result.percentage ?? 0;
                                    const rGrade = getGrade(rPct);
                                    const isSelected =
                                        (selectedResult?.examId || selectedResult?.id) ===
                                        (result.examId || result.id);

                                    return (
                                        <button
                                            type="button"
                                            key={result.examId || result.id || i}
                                            onClick={() => handleSelectResult(result)}
                                            className={`w-full flex items-center gap-3 px-3 py-3
                                  text-left border-b border-white/5 last:border-0
                                  transition-colors
                                  ${isSelected
                                                    ? 'bg-indigo-600/30 border-l-2 border-l-indigo-500'
                                                    : 'hover:bg-white/5'
                                                }`}
                                        >
                                            {/* Score ring */}
                                            <div
                                                className={`w-9 h-9 rounded-xl flex items-center
                                    justify-center flex-shrink-0 text-[11px]
                                    font-black border
                                    ${rPct >= 50
                                                        ? 'bg-emerald-900/40 border-emerald-700 text-emerald-400'
                                                        : 'bg-red-900/40 border-red-700 text-red-400'
                                                    }`}
                                            >
                                                {rPct}%
                                            </div>

                                            <div className="min-w-0 flex-1">
                                                <p className="text-xs font-bold text-white truncate">
                                                    {result.title || result.subject}
                                                </p>
                                                <p className="text-[10px] text-slate-400">
                                                    {result.subject}
                                                    {result.grade ? ` · ${result.grade}` : ''} ·{' '}
                                                    {formatDate(result.uploadedAt)}
                                                </p>
                                                {(result.conceptGaps || []).length > 0 && (
                                                    <p className="text-[10px] text-amber-400 mt-0.5 truncate">
                                                        Gaps: {result.conceptGaps.slice(0, 2).join(', ')}
                                                    </p>
                                                )}
                                            </div>

                                            <span className={`text-[10px] font-black flex-shrink-0 ${rGrade.color}`}>
                                                {rGrade.label}
                                            </span>
                                        </button>
                                    );
                                })}
                            </div>
                        )}
                    </div>
                ) : (
                    /* Single matching result */
                    selectedResult && (
                        <div
                            className="flex items-center gap-3 bg-white/5 rounded-xl
                         border border-white/10 px-3 py-2.5"
                        >
                            <div
                                className={`w-9 h-9 rounded-xl flex items-center justify-center
                            flex-shrink-0 text-[11px] font-black border
                            ${(pct ?? 0) >= 50
                                        ? 'bg-emerald-900/40 border-emerald-700 text-emerald-400'
                                        : 'bg-red-900/40 border-red-700 text-red-400'
                                    }`}
                            >
                                {pct ?? 0}%
                            </div>
                            <div className="min-w-0 flex-1">
                                <p className="text-xs font-bold text-white truncate">
                                    {selectedResult.title || selectedResult.subject}
                                </p>
                                <p className="text-[10px] text-slate-400">
                                    {selectedResult.subject}
                                    {selectedResult.grade ? ` · ${selectedResult.grade}` : ''} ·{' '}
                                    {formatDate(selectedResult.uploadedAt)}
                                </p>
                            </div>
                            {grade && (
                                <span className={`text-[10px] font-black ${grade.color}`}>
                                    {grade.label}
                                </span>
                            )}
                        </div>
                    )
                )}

                {/* Concept gaps strip */}
                {selectedResult && (selectedResult.conceptGaps || []).length > 0 && (
                    <div className="flex flex-wrap gap-1.5 mt-2">
                        {selectedResult.conceptGaps.slice(0, 4).map((gap, i) => (
                            <span
                                key={i}
                                onClick={() => sendMessage(`Explain ${gap} in simple terms`)}
                                className="text-[10px] px-2 py-0.5 rounded-full
                           bg-amber-900/30 text-amber-400 border border-amber-700/50
                           cursor-pointer hover:bg-amber-600 hover:text-white
                           transition-colors"
                            >
                                📌 {gap}
                            </span>
                        ))}
                    </div>
                )}
            </div>

            {/* ── Conversation window ─────────────────────────────────────── */}
            <div
                ref={chatScrollRef}
                className="flex-1 flex flex-col gap-3 p-4 overflow-y-auto min-h-0"
                style={{ scrollbarWidth: 'thin', scrollbarColor: 'rgba(255,255,255,0.1) transparent' }}
            >
                {chatHistory.length === 0 ? (
                    <div>
                        <p className="text-[10px] text-slate-500 mb-2 uppercase tracking-widest font-bold">
                            {selectedResult
                                ? `Suggested for ${selectedResult.subject}`
                                : 'Suggested questions'}
                        </p>
                        <div className="grid grid-cols-2 gap-2">
                            {prompts.map((prompt, i) => (
                                <button
                                    type="button"
                                    key={i}
                                    onClick={() => sendMessage(prompt)}
                                    className="bg-white/5 hover:bg-indigo-600 border border-white/10
                             hover:border-indigo-500 transition-all rounded-xl p-2.5
                             text-[11px] text-left text-slate-300 hover:text-white
                             leading-snug"
                                >
                                    {prompt}
                                </button>
                            ))}
                        </div>
                    </div>
                ) : (
                    chatHistory.map((msg, i) => (
                        <div
                            key={i}
                            className={`flex gap-2 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
                        >
                            {msg.role === 'assistant' && (
                                <div
                                    className="w-7 h-7 rounded-full bg-indigo-600 flex items-center
                             justify-center flex-shrink-0 mt-1"
                                >
                                    <Bot size={13} />
                                </div>
                            )}
                            <div
                                className={`max-w-[80%] rounded-2xl px-4 py-3 text-[12px]
                            leading-relaxed whitespace-pre-wrap
                            ${msg.role === 'user'
                                        ? 'bg-indigo-600 text-white rounded-br-sm'
                                        : 'bg-white/10 text-white border border-white/10 rounded-bl-sm'
                                    }`}
                            >
                                {msg.content}
                            </div>
                            {msg.role === 'user' && (
                                <div
                                    className="w-7 h-7 rounded-full bg-slate-600 flex items-center
                             justify-center flex-shrink-0 mt-1 text-[11px] font-black
                             text-white"
                                >
                                    {(studentId || selectedStudent?.name || 'S').charAt(0).toUpperCase()}
                                </div>
                            )}
                        </div>
                    ))
                )}

                {/* Typing indicator */}
                {isTyping && (
                    <div className="flex gap-2 justify-start">
                        <div
                            className="w-7 h-7 rounded-full bg-indigo-600 flex items-center
                         justify-center flex-shrink-0"
                        >
                            <Bot size={13} />
                        </div>
                        <div
                            className="bg-white/10 border border-white/10 rounded-2xl
                         rounded-bl-sm px-4 py-3 flex items-center gap-1.5"
                        >
                            {[0, 1, 2].map((j) => (
                                <span
                                    key={j}
                                    className="w-1.5 h-1.5 bg-indigo-400 rounded-full animate-bounce"
                                    style={{ animationDelay: `${j * 150}ms` }}
                                />
                            ))}
                        </div>
                    </div>
                )}
            </div>

            {/* ── Input bar ──────────────────────────────────────────────── */}
            <div className="px-4 pb-4 pt-2 border-t border-white/10">
                <div className="flex gap-2 items-end">
                    <textarea
                        ref={inputRef}
                        value={agentQ}
                        onChange={(e) => setAgentQ(e.target.value)}
                        onKeyDown={handleKeyDown}
                        placeholder={
                            selectedResult
                                ? `Ask about ${selectedResult.subject}...`
                                : 'Ask your AI mentor anything...'
                        }
                        rows={1}
                        className="flex-1 bg-white/10 border border-white/10 hover:border-white/20
                       focus:border-indigo-500 rounded-xl px-3 py-2.5 text-xs
                       text-white placeholder-slate-500 outline-none resize-none
                       transition-colors leading-relaxed"
                        style={{ maxHeight: 120 }}
                        onInput={(e) => {
                            e.target.style.height = 'auto';
                            e.target.style.height = `${e.target.scrollHeight}px`;
                        }}
                    />
                    <button
                        type="button"
                        onClick={() => sendMessage()}
                        disabled={!agentQ.trim() || isTyping}
                        className="w-9 h-9 bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40
                       disabled:cursor-not-allowed rounded-xl flex items-center
                       justify-center flex-shrink-0 transition-colors"
                    >
                        <Send size={15} className="text-white" />
                    </button>
                </div>
                <p className="text-[10px] text-slate-600 mt-1.5 text-center">
                    Enter to send · Shift+Enter for new line
                </p>
            </div>
        </div>
    );
}

export default AIMentor;
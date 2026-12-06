/**
 * Shaheen Sovereign Robust Speech Narrator Engine
 * Engineered specifically to overcome Android Chrome & Mobile TTS truncation,
 * buffer exhaustion, and garbage-collection cutoffs via sentence-level pipelining.
 */

let activeChunks: string[] = [];
let currentChunkIndex = 0;
let isSpeaking = false;
let globalEndCallback: (() => void) | null = null;
let currentUtterance: SpeechSynthesisUtterance | null = null;

function splitIntoSpeechChunks(text: string): string[] {
  if (!text) return [];
  // Split on sentence boundaries (. ! ?)
  const rawSentences = text.match(/[^.!?]+[.!?]+|[^.!?]+$/g) || [text];
  const chunks: string[] = [];

  rawSentences.forEach((sentence) => {
    const trimmed = sentence.trim();
    if (!trimmed) return;
    
    // If a sentence is long (> 100 characters), split gracefully on commas or semicolons
    if (trimmed.length > 100) {
      const clauses = trimmed.split(/[,;]\s+/);
      clauses.forEach((clause, idx) => {
        const cleanClause = clause.trim();
        if (!cleanClause) return;
        const punct = idx === clauses.length - 1 ? (cleanClause.endsWith('.') ? '' : '.') : ',';
        chunks.push(cleanClause + (cleanClause.endsWith('.') || cleanClause.endsWith(',') ? '' : punct));
      });
    } else {
      chunks.push(trimmed);
    }
  });

  return chunks;
}

function getBestVoice(): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices || voices.length === 0) return null;

  // Priority: Google US English > Natural > Samantha > Any en-US > Any en
  const preferred = voices.find(v => 
    v.lang === 'en-US' && (v.name.includes('Google') || v.name.includes('Natural') || v.name.includes('Samantha'))
  ) || voices.find(v => v.lang === 'en-US') 
    || voices.find(v => v.lang.startsWith('en')) 
    || voices[0];

  return preferred || null;
}

export function stopNarrative() {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;
  isSpeaking = false;
  activeChunks = [];
  currentChunkIndex = 0;
  globalEndCallback = null;
  currentUtterance = null;
  (window as any).__shaheenSpeechUtterance = null;
  window.speechSynthesis.cancel();
}

export function isNarrativeActive(): boolean {
  return isSpeaking;
}

export function speakNarrative(
  text: string, 
  options: { 
    rate?: number; 
    pitch?: number; 
    onEnd?: () => void;
    onChunkStart?: (chunk: string, index: number, total: number) => void;
  } = {}
) {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) {
    if (options.onEnd) options.onEnd();
    return;
  }

  // Cancel prior speech cleanly
  stopNarrative();

  const chunks = splitIntoSpeechChunks(text);
  if (chunks.length === 0) {
    if (options.onEnd) options.onEnd();
    return;
  }

  activeChunks = chunks;
  currentChunkIndex = 0;
  isSpeaking = true;
  globalEndCallback = options.onEnd || null;

  const rate = options.rate ?? 0.95;
  const pitch = options.pitch ?? 1.0;

  function playNextChunk() {
    if (!isSpeaking) return;

    if (currentChunkIndex >= activeChunks.length) {
      isSpeaking = false;
      currentUtterance = null;
      (window as any).__shaheenSpeechUtterance = null;
      if (globalEndCallback) {
        const cb = globalEndCallback;
        globalEndCallback = null;
        cb();
      }
      return;
    }

    const chunk = activeChunks[currentChunkIndex];
    const total = activeChunks.length;
    const idx = currentChunkIndex;
    currentChunkIndex++;

    if (options.onChunkStart) {
      options.onChunkStart(chunk, idx, total);
    }

    const utterance = new SpeechSynthesisUtterance(chunk);
    utterance.lang = 'en-US';
    utterance.rate = rate;
    utterance.pitch = pitch;

    const voice = getBestVoice();
    if (voice) {
      utterance.voice = voice;
    }

    // Retain globally to prevent V8 Garbage Collector from early-killing utterance
    currentUtterance = utterance;
    (window as any).__shaheenSpeechUtterance = utterance;

    utterance.onend = () => {
      // Natural 65ms cadence between sentence clauses
      setTimeout(() => {
        if (isSpeaking) {
          playNextChunk();
        }
      }, 65);
    };

    utterance.onerror = (e) => {
      console.warn('Speech chunk error (advancing to next):', e);
      // Auto-recover so the speech NEVER gets permanently stuck or silent
      setTimeout(() => {
        if (isSpeaking) {
          playNextChunk();
        }
      }, 80);
    };

    try {
      window.speechSynthesis.speak(utterance);
    } catch (err) {
      console.warn('speechSynthesis.speak exception:', err);
      setTimeout(playNextChunk, 80);
    }
  }

  // If voices are not yet loaded (async in Chrome), wait for onvoiceschanged
  const voices = window.speechSynthesis.getVoices();
  if (voices.length === 0 && 'onvoiceschanged' in window.speechSynthesis) {
    window.speechSynthesis.onvoiceschanged = () => {
      window.speechSynthesis.onvoiceschanged = null;
      playNextChunk();
    };
    // Fallback trigger after 200ms in case onvoiceschanged does not fire
    setTimeout(() => {
      if (isSpeaking && currentChunkIndex === 0) {
        playNextChunk();
      }
    }, 200);
  } else {
    playNextChunk();
  }
}

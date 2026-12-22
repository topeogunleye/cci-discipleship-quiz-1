import { type TranscriptCue } from '../schema.js';
export declare function srtTimeToMs(s: string): number;
export declare function shortTimeToMs(s: string): number;
/** Parse legacy .srt files (transcript/ directory). */
export declare function parseSrt(text: string): TranscriptCue[];
/** Parse section transcripts (transcripts/ directory) with **Speaker** *[mm:ss]*: text lines. */
export declare function parseMarkdownTranscript(text: string): TranscriptCue[];
/** Chunk a transcript into citation-ready passages with stable hash IDs. */
export declare function chunkTranscript(transcriptId: string, cues: TranscriptCue[], targetWords?: number): Array<{
    id: string;
    lessonIndex: number;
    text: string;
    startMs: number;
    endMs: number;
    speaker: string | null;
    cueIndex: number;
}>;

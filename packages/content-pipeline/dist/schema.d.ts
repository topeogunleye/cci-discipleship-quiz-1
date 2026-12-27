import { z } from 'zod';
/**
 * Deterministic content hash ID.
 * Hash = sha256(canonicalJson(payload)) truncated to 16 hex chars, prefixed.
 * Canonical JSON: keys sorted, no whitespace — so the same logical content
 * always yields the same ID regardless of key insertion order.
 */
export declare function contentHash(prefix: string, payload: unknown): string;
export declare function stableStringify(value: unknown): string;
/** Normalize text for hashing: collapse whitespace, strip BOM, trim. */
export declare function normalizeForHash(s: string): string;
export declare const ArtifactHeader: z.ZodObject<{
    schemaVersion: z.ZodLiteral<2>;
    artifactType: z.ZodEnum<["deck", "curriculum", "transcript", "episode", "chunk-index"]>;
    generatedAt: z.ZodString;
    generator: z.ZodString;
    sourceFingerprint: z.ZodString;
}, "strip", z.ZodTypeAny, {
    schemaVersion: 2;
    artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
    generatedAt: string;
    generator: string;
    sourceFingerprint: string;
}, {
    schemaVersion: 2;
    artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
    generatedAt: string;
    generator: string;
    sourceFingerprint: string;
}>;
export type ArtifactHeader = z.infer<typeof ArtifactHeader>;
export declare const QuizOption: z.ZodObject<{
    letter: z.ZodEnum<["A", "B", "C", "D"]>;
    text: z.ZodString;
}, "strip", z.ZodTypeAny, {
    letter: "A" | "B" | "C" | "D";
    text: string;
}, {
    letter: "A" | "B" | "C" | "D";
    text: string;
}>;
export declare const QuizQuestion: z.ZodObject<{
    /** Deterministic content hash — survives deck/question reordering. */
    id: z.ZodString;
    /** Legacy v1 card ID ("q<n>" within deck) for progress migration. */
    legacyId: z.ZodString;
    /** 1-based index within its deck at parse time (informational only). */
    lessonIndex: z.ZodNumber;
    deckId: z.ZodString;
    deckTitle: z.ZodString;
    sourceFile: z.ZodString;
    sourceLine: z.ZodNumber;
    question: z.ZodString;
    options: z.ZodArray<z.ZodObject<{
        letter: z.ZodEnum<["A", "B", "C", "D"]>;
        text: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        letter: "A" | "B" | "C" | "D";
        text: string;
    }, {
        letter: "A" | "B" | "C" | "D";
        text: string;
    }>, "many">;
    /** Letter of the correct option. */
    answer: z.ZodEnum<["A", "B", "C", "D"]>;
    explanation: z.ZodDefault<z.ZodString>;
    ref: z.ZodDefault<z.ZodString>;
    bible: z.ZodDefault<z.ZodString>;
    /** Content hash of the question body (question + options + answer), excluding metadata. */
    bodyHash: z.ZodString;
}, "strip", z.ZodTypeAny, {
    options: {
        letter: "A" | "B" | "C" | "D";
        text: string;
    }[];
    id: string;
    legacyId: string;
    lessonIndex: number;
    deckId: string;
    deckTitle: string;
    sourceFile: string;
    sourceLine: number;
    question: string;
    answer: "A" | "B" | "C" | "D";
    explanation: string;
    ref: string;
    bible: string;
    bodyHash: string;
}, {
    options: {
        letter: "A" | "B" | "C" | "D";
        text: string;
    }[];
    id: string;
    legacyId: string;
    lessonIndex: number;
    deckId: string;
    deckTitle: string;
    sourceFile: string;
    sourceLine: number;
    question: string;
    answer: "A" | "B" | "C" | "D";
    bodyHash: string;
    explanation?: string | undefined;
    ref?: string | undefined;
    bible?: string | undefined;
}>;
export type QuizQuestion = z.infer<typeof QuizQuestion>;
export declare const DeckArtifact: z.ZodObject<{
    header: z.ZodObject<{
        schemaVersion: z.ZodLiteral<2>;
        artifactType: z.ZodEnum<["deck", "curriculum", "transcript", "episode", "chunk-index"]>;
        generatedAt: z.ZodString;
        generator: z.ZodString;
        sourceFingerprint: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    }, {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    }>;
    deck: z.ZodObject<{
        id: z.ZodString;
        title: z.ZodString;
        sourceFile: z.ZodString;
        curriculum: z.ZodNullable<z.ZodString>;
        questions: z.ZodArray<z.ZodObject<{
            /** Deterministic content hash — survives deck/question reordering. */
            id: z.ZodString;
            /** Legacy v1 card ID ("q<n>" within deck) for progress migration. */
            legacyId: z.ZodString;
            /** 1-based index within its deck at parse time (informational only). */
            lessonIndex: z.ZodNumber;
            deckId: z.ZodString;
            deckTitle: z.ZodString;
            sourceFile: z.ZodString;
            sourceLine: z.ZodNumber;
            question: z.ZodString;
            options: z.ZodArray<z.ZodObject<{
                letter: z.ZodEnum<["A", "B", "C", "D"]>;
                text: z.ZodString;
            }, "strip", z.ZodTypeAny, {
                letter: "A" | "B" | "C" | "D";
                text: string;
            }, {
                letter: "A" | "B" | "C" | "D";
                text: string;
            }>, "many">;
            /** Letter of the correct option. */
            answer: z.ZodEnum<["A", "B", "C", "D"]>;
            explanation: z.ZodDefault<z.ZodString>;
            ref: z.ZodDefault<z.ZodString>;
            bible: z.ZodDefault<z.ZodString>;
            /** Content hash of the question body (question + options + answer), excluding metadata. */
            bodyHash: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            options: {
                letter: "A" | "B" | "C" | "D";
                text: string;
            }[];
            id: string;
            legacyId: string;
            lessonIndex: number;
            deckId: string;
            deckTitle: string;
            sourceFile: string;
            sourceLine: number;
            question: string;
            answer: "A" | "B" | "C" | "D";
            explanation: string;
            ref: string;
            bible: string;
            bodyHash: string;
        }, {
            options: {
                letter: "A" | "B" | "C" | "D";
                text: string;
            }[];
            id: string;
            legacyId: string;
            lessonIndex: number;
            deckId: string;
            deckTitle: string;
            sourceFile: string;
            sourceLine: number;
            question: string;
            answer: "A" | "B" | "C" | "D";
            bodyHash: string;
            explanation?: string | undefined;
            ref?: string | undefined;
            bible?: string | undefined;
        }>, "many">;
    }, "strip", z.ZodTypeAny, {
        curriculum: string | null;
        id: string;
        sourceFile: string;
        title: string;
        questions: {
            options: {
                letter: "A" | "B" | "C" | "D";
                text: string;
            }[];
            id: string;
            legacyId: string;
            lessonIndex: number;
            deckId: string;
            deckTitle: string;
            sourceFile: string;
            sourceLine: number;
            question: string;
            answer: "A" | "B" | "C" | "D";
            explanation: string;
            ref: string;
            bible: string;
            bodyHash: string;
        }[];
    }, {
        curriculum: string | null;
        id: string;
        sourceFile: string;
        title: string;
        questions: {
            options: {
                letter: "A" | "B" | "C" | "D";
                text: string;
            }[];
            id: string;
            legacyId: string;
            lessonIndex: number;
            deckId: string;
            deckTitle: string;
            sourceFile: string;
            sourceLine: number;
            question: string;
            answer: "A" | "B" | "C" | "D";
            bodyHash: string;
            explanation?: string | undefined;
            ref?: string | undefined;
            bible?: string | undefined;
        }[];
    }>;
}, "strip", z.ZodTypeAny, {
    deck: {
        curriculum: string | null;
        id: string;
        sourceFile: string;
        title: string;
        questions: {
            options: {
                letter: "A" | "B" | "C" | "D";
                text: string;
            }[];
            id: string;
            legacyId: string;
            lessonIndex: number;
            deckId: string;
            deckTitle: string;
            sourceFile: string;
            sourceLine: number;
            question: string;
            answer: "A" | "B" | "C" | "D";
            explanation: string;
            ref: string;
            bible: string;
            bodyHash: string;
        }[];
    };
    header: {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    };
}, {
    deck: {
        curriculum: string | null;
        id: string;
        sourceFile: string;
        title: string;
        questions: {
            options: {
                letter: "A" | "B" | "C" | "D";
                text: string;
            }[];
            id: string;
            legacyId: string;
            lessonIndex: number;
            deckId: string;
            deckTitle: string;
            sourceFile: string;
            sourceLine: number;
            question: string;
            answer: "A" | "B" | "C" | "D";
            bodyHash: string;
            explanation?: string | undefined;
            ref?: string | undefined;
            bible?: string | undefined;
        }[];
    };
    header: {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    };
}>;
export type DeckArtifact = z.infer<typeof DeckArtifact>;
export declare const EpisodeMeta: z.ZodObject<{
    series: z.ZodOptional<z.ZodString>;
    speaker: z.ZodOptional<z.ZodString>;
    playlistId: z.ZodOptional<z.ZodString>;
    parts: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
}, "strip", z.ZodTypeAny, {
    series?: string | undefined;
    speaker?: string | undefined;
    playlistId?: string | undefined;
    parts?: Record<string, string> | undefined;
}, {
    series?: string | undefined;
    speaker?: string | undefined;
    playlistId?: string | undefined;
    parts?: Record<string, string> | undefined;
}>;
export declare const Episode: z.ZodObject<{
    videoId: z.ZodString;
    title: z.ZodString;
    meta: z.ZodDefault<z.ZodObject<{
        series: z.ZodOptional<z.ZodString>;
        speaker: z.ZodOptional<z.ZodString>;
        playlistId: z.ZodOptional<z.ZodString>;
        parts: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
    }, "strip", z.ZodTypeAny, {
        series?: string | undefined;
        speaker?: string | undefined;
        playlistId?: string | undefined;
        parts?: Record<string, string> | undefined;
    }, {
        series?: string | undefined;
        speaker?: string | undefined;
        playlistId?: string | undefined;
        parts?: Record<string, string> | undefined;
    }>>;
}, "strip", z.ZodTypeAny, {
    title: string;
    videoId: string;
    meta: {
        series?: string | undefined;
        speaker?: string | undefined;
        playlistId?: string | undefined;
        parts?: Record<string, string> | undefined;
    };
}, {
    title: string;
    videoId: string;
    meta?: {
        series?: string | undefined;
        speaker?: string | undefined;
        playlistId?: string | undefined;
        parts?: Record<string, string> | undefined;
    } | undefined;
}>;
export type Episode = z.infer<typeof Episode>;
export declare const CurriculumArtifact: z.ZodObject<{
    header: z.ZodObject<{
        schemaVersion: z.ZodLiteral<2>;
        artifactType: z.ZodEnum<["deck", "curriculum", "transcript", "episode", "chunk-index"]>;
        generatedAt: z.ZodString;
        generator: z.ZodString;
        sourceFingerprint: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    }, {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    }>;
    curriculum: z.ZodObject<{
        id: z.ZodString;
        edition: z.ZodNullable<z.ZodObject<{
            videoId: z.ZodString;
            title: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            title: string;
            videoId: string;
        }, {
            title: string;
            videoId: string;
        }>>;
        episodes: z.ZodArray<z.ZodObject<{
            videoId: z.ZodString;
            title: z.ZodString;
            meta: z.ZodDefault<z.ZodObject<{
                series: z.ZodOptional<z.ZodString>;
                speaker: z.ZodOptional<z.ZodString>;
                playlistId: z.ZodOptional<z.ZodString>;
                parts: z.ZodOptional<z.ZodRecord<z.ZodString, z.ZodString>>;
            }, "strip", z.ZodTypeAny, {
                series?: string | undefined;
                speaker?: string | undefined;
                playlistId?: string | undefined;
                parts?: Record<string, string> | undefined;
            }, {
                series?: string | undefined;
                speaker?: string | undefined;
                playlistId?: string | undefined;
                parts?: Record<string, string> | undefined;
            }>>;
        }, "strip", z.ZodTypeAny, {
            title: string;
            videoId: string;
            meta: {
                series?: string | undefined;
                speaker?: string | undefined;
                playlistId?: string | undefined;
                parts?: Record<string, string> | undefined;
            };
        }, {
            title: string;
            videoId: string;
            meta?: {
                series?: string | undefined;
                speaker?: string | undefined;
                playlistId?: string | undefined;
                parts?: Record<string, string> | undefined;
            } | undefined;
        }>, "many">;
        decks: z.ZodArray<z.ZodString, "many">;
    }, "strip", z.ZodTypeAny, {
        id: string;
        edition: {
            title: string;
            videoId: string;
        } | null;
        episodes: {
            title: string;
            videoId: string;
            meta: {
                series?: string | undefined;
                speaker?: string | undefined;
                playlistId?: string | undefined;
                parts?: Record<string, string> | undefined;
            };
        }[];
        decks: string[];
    }, {
        id: string;
        edition: {
            title: string;
            videoId: string;
        } | null;
        episodes: {
            title: string;
            videoId: string;
            meta?: {
                series?: string | undefined;
                speaker?: string | undefined;
                playlistId?: string | undefined;
                parts?: Record<string, string> | undefined;
            } | undefined;
        }[];
        decks: string[];
    }>;
}, "strip", z.ZodTypeAny, {
    curriculum: {
        id: string;
        edition: {
            title: string;
            videoId: string;
        } | null;
        episodes: {
            title: string;
            videoId: string;
            meta: {
                series?: string | undefined;
                speaker?: string | undefined;
                playlistId?: string | undefined;
                parts?: Record<string, string> | undefined;
            };
        }[];
        decks: string[];
    };
    header: {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    };
}, {
    curriculum: {
        id: string;
        edition: {
            title: string;
            videoId: string;
        } | null;
        episodes: {
            title: string;
            videoId: string;
            meta?: {
                series?: string | undefined;
                speaker?: string | undefined;
                playlistId?: string | undefined;
                parts?: Record<string, string> | undefined;
            } | undefined;
        }[];
        decks: string[];
    };
    header: {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    };
}>;
export type CurriculumArtifact = z.infer<typeof CurriculumArtifact>;
export declare const TranscriptCue: z.ZodObject<{
    index: z.ZodNumber;
    startMs: z.ZodNumber;
    endMs: z.ZodNumber;
    speaker: z.ZodNullable<z.ZodString>;
    text: z.ZodString;
}, "strip", z.ZodTypeAny, {
    text: string;
    speaker: string | null;
    index: number;
    startMs: number;
    endMs: number;
}, {
    text: string;
    speaker: string | null;
    index: number;
    startMs: number;
    endMs: number;
}>;
export type TranscriptCue = z.infer<typeof TranscriptCue>;
export declare const TranscriptArtifact: z.ZodObject<{
    header: z.ZodObject<{
        schemaVersion: z.ZodLiteral<2>;
        artifactType: z.ZodEnum<["deck", "curriculum", "transcript", "episode", "chunk-index"]>;
        generatedAt: z.ZodString;
        generator: z.ZodString;
        sourceFingerprint: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    }, {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    }>;
    transcript: z.ZodObject<{
        id: z.ZodString;
        sourceFile: z.ZodString;
        section: z.ZodNullable<z.ZodString>;
        title: z.ZodString;
        format: z.ZodEnum<["srt", "markdown-timestamped"]>;
        cues: z.ZodArray<z.ZodObject<{
            index: z.ZodNumber;
            startMs: z.ZodNumber;
            endMs: z.ZodNumber;
            speaker: z.ZodNullable<z.ZodString>;
            text: z.ZodString;
        }, "strip", z.ZodTypeAny, {
            text: string;
            speaker: string | null;
            index: number;
            startMs: number;
            endMs: number;
        }, {
            text: string;
            speaker: string | null;
            index: number;
            startMs: number;
            endMs: number;
        }>, "many">;
    }, "strip", z.ZodTypeAny, {
        id: string;
        sourceFile: string;
        title: string;
        section: string | null;
        format: "srt" | "markdown-timestamped";
        cues: {
            text: string;
            speaker: string | null;
            index: number;
            startMs: number;
            endMs: number;
        }[];
    }, {
        id: string;
        sourceFile: string;
        title: string;
        section: string | null;
        format: "srt" | "markdown-timestamped";
        cues: {
            text: string;
            speaker: string | null;
            index: number;
            startMs: number;
            endMs: number;
        }[];
    }>;
}, "strip", z.ZodTypeAny, {
    transcript: {
        id: string;
        sourceFile: string;
        title: string;
        section: string | null;
        format: "srt" | "markdown-timestamped";
        cues: {
            text: string;
            speaker: string | null;
            index: number;
            startMs: number;
            endMs: number;
        }[];
    };
    header: {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    };
}, {
    transcript: {
        id: string;
        sourceFile: string;
        title: string;
        section: string | null;
        format: "srt" | "markdown-timestamped";
        cues: {
            text: string;
            speaker: string | null;
            index: number;
            startMs: number;
            endMs: number;
        }[];
    };
    header: {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    };
}>;
export type TranscriptArtifact = z.infer<typeof TranscriptArtifact>;
export declare const TextChunk: z.ZodObject<{
    id: z.ZodString;
    /** Lesson index: index of the owning lesson/deck/question within its ordered parent. */
    lessonIndex: z.ZodNumber;
    kind: z.ZodEnum<["quiz-question", "transcript"]>;
    text: z.ZodString;
    citations: z.ZodArray<z.ZodObject<{
        sourceFile: z.ZodString;
        /** For quiz: question line. For transcripts: cue index. */
        line: z.ZodDefault<z.ZodNumber>;
        /** Timestamp metadata for transcript chunks, ms. */
        startMs: z.ZodDefault<z.ZodNumber>;
        endMs: z.ZodDefault<z.ZodNumber>;
        speaker: z.ZodDefault<z.ZodNullable<z.ZodString>>;
    }, "strip", z.ZodTypeAny, {
        sourceFile: string;
        speaker: string | null;
        startMs: number;
        endMs: number;
        line: number;
    }, {
        sourceFile: string;
        speaker?: string | null | undefined;
        startMs?: number | undefined;
        endMs?: number | undefined;
        line?: number | undefined;
    }>, "many">;
    questionId: z.ZodNullable<z.ZodString>;
    transcriptId: z.ZodNullable<z.ZodString>;
}, "strip", z.ZodTypeAny, {
    text: string;
    id: string;
    lessonIndex: number;
    kind: "transcript" | "quiz-question";
    citations: {
        sourceFile: string;
        speaker: string | null;
        startMs: number;
        endMs: number;
        line: number;
    }[];
    questionId: string | null;
    transcriptId: string | null;
}, {
    text: string;
    id: string;
    lessonIndex: number;
    kind: "transcript" | "quiz-question";
    citations: {
        sourceFile: string;
        speaker?: string | null | undefined;
        startMs?: number | undefined;
        endMs?: number | undefined;
        line?: number | undefined;
    }[];
    questionId: string | null;
    transcriptId: string | null;
}>;
export type TextChunk = z.infer<typeof TextChunk>;
export declare const ChunkIndexArtifact: z.ZodObject<{
    header: z.ZodObject<{
        schemaVersion: z.ZodLiteral<2>;
        artifactType: z.ZodEnum<["deck", "curriculum", "transcript", "episode", "chunk-index"]>;
        generatedAt: z.ZodString;
        generator: z.ZodString;
        sourceFingerprint: z.ZodString;
    }, "strip", z.ZodTypeAny, {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    }, {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    }>;
    chunks: z.ZodArray<z.ZodObject<{
        id: z.ZodString;
        /** Lesson index: index of the owning lesson/deck/question within its ordered parent. */
        lessonIndex: z.ZodNumber;
        kind: z.ZodEnum<["quiz-question", "transcript"]>;
        text: z.ZodString;
        citations: z.ZodArray<z.ZodObject<{
            sourceFile: z.ZodString;
            /** For quiz: question line. For transcripts: cue index. */
            line: z.ZodDefault<z.ZodNumber>;
            /** Timestamp metadata for transcript chunks, ms. */
            startMs: z.ZodDefault<z.ZodNumber>;
            endMs: z.ZodDefault<z.ZodNumber>;
            speaker: z.ZodDefault<z.ZodNullable<z.ZodString>>;
        }, "strip", z.ZodTypeAny, {
            sourceFile: string;
            speaker: string | null;
            startMs: number;
            endMs: number;
            line: number;
        }, {
            sourceFile: string;
            speaker?: string | null | undefined;
            startMs?: number | undefined;
            endMs?: number | undefined;
            line?: number | undefined;
        }>, "many">;
        questionId: z.ZodNullable<z.ZodString>;
        transcriptId: z.ZodNullable<z.ZodString>;
    }, "strip", z.ZodTypeAny, {
        text: string;
        id: string;
        lessonIndex: number;
        kind: "transcript" | "quiz-question";
        citations: {
            sourceFile: string;
            speaker: string | null;
            startMs: number;
            endMs: number;
            line: number;
        }[];
        questionId: string | null;
        transcriptId: string | null;
    }, {
        text: string;
        id: string;
        lessonIndex: number;
        kind: "transcript" | "quiz-question";
        citations: {
            sourceFile: string;
            speaker?: string | null | undefined;
            startMs?: number | undefined;
            endMs?: number | undefined;
            line?: number | undefined;
        }[];
        questionId: string | null;
        transcriptId: string | null;
    }>, "many">;
}, "strip", z.ZodTypeAny, {
    header: {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    };
    chunks: {
        text: string;
        id: string;
        lessonIndex: number;
        kind: "transcript" | "quiz-question";
        citations: {
            sourceFile: string;
            speaker: string | null;
            startMs: number;
            endMs: number;
            line: number;
        }[];
        questionId: string | null;
        transcriptId: string | null;
    }[];
}, {
    header: {
        schemaVersion: 2;
        artifactType: "deck" | "curriculum" | "transcript" | "episode" | "chunk-index";
        generatedAt: string;
        generator: string;
        sourceFingerprint: string;
    };
    chunks: {
        text: string;
        id: string;
        lessonIndex: number;
        kind: "transcript" | "quiz-question";
        citations: {
            sourceFile: string;
            speaker?: string | null | undefined;
            startMs?: number | undefined;
            endMs?: number | undefined;
            line?: number | undefined;
        }[];
        questionId: string | null;
        transcriptId: string | null;
    }[];
}>;
export declare const PipelineReport: z.ZodObject<{
    decks: z.ZodNumber;
    questions: z.ZodNumber;
    curricula: z.ZodNumber;
    episodes: z.ZodNumber;
    transcripts: z.ZodNumber;
    chunks: z.ZodNumber;
    errors: z.ZodArray<z.ZodString, "many">;
    warnings: z.ZodArray<z.ZodString, "many">;
}, "strip", z.ZodTypeAny, {
    questions: number;
    episodes: number;
    decks: number;
    chunks: number;
    curricula: number;
    transcripts: number;
    errors: string[];
    warnings: string[];
}, {
    questions: number;
    episodes: number;
    decks: number;
    chunks: number;
    curricula: number;
    transcripts: number;
    errors: string[];
    warnings: string[];
}>;

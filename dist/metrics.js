"use strict";
var __createBinding = (this && this.__createBinding) || (Object.create ? (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    var desc = Object.getOwnPropertyDescriptor(m, k);
    if (!desc || ("get" in desc ? !m.__esModule : desc.writable || desc.configurable)) {
      desc = { enumerable: true, get: function() { return m[k]; } };
    }
    Object.defineProperty(o, k2, desc);
}) : (function(o, m, k, k2) {
    if (k2 === undefined) k2 = k;
    o[k2] = m[k];
}));
var __setModuleDefault = (this && this.__setModuleDefault) || (Object.create ? (function(o, v) {
    Object.defineProperty(o, "default", { enumerable: true, value: v });
}) : function(o, v) {
    o["default"] = v;
});
var __importStar = (this && this.__importStar) || (function () {
    var ownKeys = function(o) {
        ownKeys = Object.getOwnPropertyNames || function (o) {
            var ar = [];
            for (var k in o) if (Object.prototype.hasOwnProperty.call(o, k)) ar[ar.length] = k;
            return ar;
        };
        return ownKeys(o);
    };
    return function (mod) {
        if (mod && mod.__esModule) return mod;
        var result = {};
        if (mod != null) for (var k = ownKeys(mod), i = 0; i < k.length; i++) if (k[i] !== "default") __createBinding(result, mod, k[i]);
        __setModuleDefault(result, mod);
        return result;
    };
})();
Object.defineProperty(exports, "__esModule", { value: true });
exports.MetricsClassifier = void 0;
const path = __importStar(require("path"));
class MetricsClassifier {
    /**
     * Classify the primary change type based on diff files and structures.
     */
    static classify(diff, commitMessage = '') {
        if (diff.filesChanged === 0) {
            return { changeType: 'unknown', confidence: 1.0 };
        }
        let docsScore = 0;
        let testScore = 0;
        let configScore = 0;
        let styleScore = 0;
        let featureScore = 0;
        let refactorScore = 0;
        for (const file of diff.files) {
            const filepath = file.path.toLowerCase();
            const ext = path.extname(filepath);
            // 1. Documentation files
            if (ext === '.md' ||
                ext === '.txt' ||
                filepath.includes('/docs/') ||
                filepath.includes('/license')) {
                docsScore += file.insertions + file.deletions + 10;
                continue;
            }
            // 2. Test files
            if (filepath.includes('test') ||
                filepath.includes('spec') ||
                filepath.includes('__tests__')) {
                testScore += file.insertions + file.deletions + 10;
                continue;
            }
            // 3. Config files
            if (filepath.endsWith('.json') ||
                filepath.endsWith('.yaml') ||
                filepath.endsWith('.yml') ||
                filepath.endsWith('.toml') ||
                filepath.startsWith('.') ||
                filepath.includes('config')) {
                configScore += file.insertions + file.deletions + 10;
                continue;
            }
            // 4. Style sheets
            if (ext === '.css' || ext === '.scss' || ext === '.sass' || ext === '.less') {
                styleScore += file.insertions + file.deletions + 10;
                continue;
            }
            // 5. Code changes - Feature vs Bugfix/Refactor heuristic
            // Greenfield code dumps (lots of insertions, very few deletions) suggest feature
            const linesChanged = file.insertions + file.deletions;
            if (linesChanged > 0) {
                const ratio = file.insertions / linesChanged;
                if (ratio > 0.8 && file.insertions > 20) {
                    featureScore += file.insertions;
                }
                else {
                    refactorScore += file.insertions + file.deletions;
                }
            }
        }
        const scores = [
            { type: 'docs', score: docsScore },
            { type: 'test', score: testScore },
            { type: 'config', score: configScore },
            { type: 'style', score: styleScore },
            { type: 'feature', score: featureScore },
            { type: 'refactor', score: refactorScore }
        ];
        // Sort by descending score
        scores.sort((a, b) => b.score - a.score);
        const top = scores[0];
        if (top.score === 0) {
            return { changeType: 'unknown', confidence: 0.5 };
        }
        const totalScore = scores.reduce((sum, item) => sum + item.score, 0);
        const confidence = parseFloat((top.score / totalScore).toFixed(2));
        // Refine refactor vs bugfix
        // If it's a code edit, default to bugfix if commit msg suggests fix, otherwise refactor
        let changeType = top.type;
        const msg = commitMessage.toLowerCase();
        const isFixMsg = msg && (msg.includes('fix') ||
            msg.includes('bug') ||
            msg.includes('issue') ||
            msg.includes('patch') ||
            msg.includes('resolve') ||
            msg.includes('close'));
        if ((changeType === 'refactor' || changeType === 'feature' || changeType === 'unknown') && isFixMsg) {
            changeType = 'bugfix';
        }
        return {
            changeType,
            confidence
        };
    }
}
exports.MetricsClassifier = MetricsClassifier;

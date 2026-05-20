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
exports.CliHelper = void 0;
const readline = __importStar(require("readline"));
class CliHelper {
    static rl = null;
    static initInterface() {
        if (!this.rl) {
            this.rl = readline.createInterface({
                input: process.stdin,
                output: process.stdout
            });
        }
    }
    static closeInterface() {
        if (this.rl) {
            this.rl.close();
            this.rl = null;
        }
    }
    /**
     * Prompts the user with a text question.
     */
    static askQuestion(query) {
        this.initInterface();
        return new Promise((resolve) => {
            this.rl.question(query, (answer) => {
                resolve(answer.trim());
            });
        });
    }
    /**
     * Prompts the user with a multiple-choice question.
     */
    static async askChoice(query, options) {
        console.log(`\n${query}`);
        options.forEach((opt, idx) => {
            console.log(`  ${idx + 1}: ${opt}`);
        });
        while (true) {
            const answer = await this.askQuestion(`Choice [1-${options.length}]: `);
            const choice = parseInt(answer, 10);
            if (choice >= 1 && choice <= options.length) {
                return choice;
            }
            console.log(`Invalid choice. Please select a number between 1 and ${options.length}.`);
        }
    }
    /**
     * Prompts the user for a Likert rating scale (1-5).
     */
    static async askLikert(query, description) {
        console.log(`\n✏️  ${query}`);
        console.log(`   (Scale 1-5: ${description})`);
        while (true) {
            const answer = await this.askQuestion('Score [1-5]: ');
            const val = parseInt(answer, 10);
            if (val >= 1 && val <= 5) {
                return val;
            }
            console.log('Invalid input. Please enter a score from 1 to 5.');
        }
    }
    /**
     * Prompts the user for task complexity.
     */
    static async askComplexity() {
        const choice = await this.askChoice('Rate Task Complexity:', [
            'Low (simple bugfixes, refactorings, documentation changes)',
            'Medium (standard features, styling changes, unit test suites)',
            'High (large architectural adjustments, complex algorithms)'
        ]);
        if (choice === 1)
            return 'low';
        if (choice === 2)
            return 'medium';
        return 'high';
    }
}
exports.CliHelper = CliHelper;

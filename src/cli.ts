import * as readline from 'readline';

export class CliHelper {
  private static rl: readline.Interface | null = null;

  static initInterface(): void {
    if (!this.rl) {
      this.rl = readline.createInterface({
        input: process.stdin,
        output: process.stdout
      });
    }
  }

  static closeInterface(): void {
    if (this.rl) {
      this.rl.close();
      this.rl = null;
    }
  }

  /**
   * Prompts the user with a text question.
   */
  static askQuestion(query: string): Promise<string> {
    this.initInterface();
    return new Promise((resolve) => {
      this.rl!.question(query, (answer) => {
        resolve(answer.trim());
      });
    });
  }

  /**
   * Prompts the user with a multiple-choice question.
   */
  static async askChoice(query: string, options: string[]): Promise<number> {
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
  static async askLikert(query: string, description: string): Promise<1 | 2 | 3 | 4 | 5> {
    console.log(`\n✏️  ${query}`);
    console.log(`   (Scale 1-5: ${description})`);
    
    while (true) {
      const answer = await this.askQuestion('Score [1-5]: ');
      const val = parseInt(answer, 10);
      if (val >= 1 && val <= 5) {
        return val as any;
      }
      console.log('Invalid input. Please enter a score from 1 to 5.');
    }
  }

  /**
   * Prompts the user for task complexity.
   */
  static async askComplexity(): Promise<'low' | 'medium' | 'high'> {
    const choice = await this.askChoice('Rate Task Complexity:', [
      'Low (simple bugfixes, refactorings, documentation changes)',
      'Medium (standard features, styling changes, unit test suites)',
      'High (large architectural adjustments, complex algorithms)'
    ]);
    if (choice === 1) return 'low';
    if (choice === 2) return 'medium';
    return 'high';
  }
}

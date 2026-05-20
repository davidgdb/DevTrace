import json
import os
import pandas as pd

def load_sessions_jsonl(storage_dir=".devtrace"):
    """
    Loads DevTrace-AI sessions from the sessions.jsonl database into a pandas DataFrame.
    """
    if os.path.isfile(storage_dir):
        jsonl_path = storage_dir
    else:
        jsonl_path = os.path.join(storage_dir, "sessions.jsonl")

    if not os.path.exists(jsonl_path):
        raise FileNotFoundError(f"DevTrace database not found at: {jsonl_path}")

    records = []
    with open(jsonl_path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.strip()
            if not line:
                continue
            try:
                data = json.loads(line)
                
                # Flatten the data structure slightly for easier analysis
                flat_record = {
                    "id": data.get("id"),
                    "timestamp": pd.to_datetime(data.get("timestamp")),
                    "commit_hash": data.get("commitHash"),
                    "branch_name": data.get("branchName"),
                    "ai_tool": data.get("aiTool"),
                    "ai_tool_confidence": data.get("aiToolConfidence"),
                    "change_type": data.get("changeType"),
                    "change_type_confidence": data.get("changeTypeConfidence"),
                    
                    # Diff stats
                    "files_changed": data.get("diff", {}).get("filesChanged", 0),
                    "insertions": data.get("diff", {}).get("totalInsertions", 0),
                    "deletions": data.get("diff", {}).get("totalDeletions", 0),
                    "net_lines": data.get("diff", {}).get("netLines", 0),
                    
                    # Test runner stats
                    "test_command": data.get("testResult", {}).get("command") if data.get("testResult") else None,
                    "test_exit_code": data.get("testResult", {}).get("exitCode") if data.get("testResult") else None,
                    "tests_passed": data.get("testResult", {}).get("passed", 0) if data.get("testResult") else 0,
                    "tests_failed": data.get("testResult", {}).get("failed", 0) if data.get("testResult") else 0,
                    
                    # Qualitative annotations
                    "correctness": data.get("annotation", {}).get("correctness") if data.get("annotation") else None,
                    "completeness": data.get("annotation", {}).get("completeness") if data.get("annotation") else None,
                    "effort_to_integrate": data.get("annotation", {}).get("effortToIntegrate") if data.get("annotation") else None,
                    "task_complexity": data.get("annotation", {}).get("taskComplexity") if data.get("annotation") else None,
                    "llm_model": data.get("annotation", {}).get("llmModelName") if data.get("annotation") else None,
                    "notes": data.get("annotation", {}).get("notes") if data.get("annotation") else None,
                    
                    # Survival metrics
                    "survival_rate": data.get("churn", {}).get("survivalRate") if data.get("churn") else None,
                    "lines_reverted": data.get("churn", {}).get("linesReverted") if data.get("churn") else None,
                }
                records.append(flat_record)
            except Exception as e:
                print(f"Warning: failed to parse line: {e}")
                
    df = pd.DataFrame(records)
    return df
# Alias for backwards compatibility / alternate naming
load_devtrace_data = load_sessions_jsonl

if __name__ == "__main__":
    import sys
    path_arg = sys.argv[1] if len(sys.argv) > 1 else ".devtrace"
    try:
        df = load_sessions_jsonl(path_arg)
        print(f"Successfully loaded {len(df)} sessions into DataFrame:")
        print(df.info())
        print("\nFirst 5 rows:")
        print(df.head())
    except Exception as e:
        print(f"Error: {e}")

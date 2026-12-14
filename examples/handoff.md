# Handoff: Implement handoff protocol

Persist a portable handoff without overstating verification.

**Status:** in_progress

This is the Markdown form of `handoff.json`; its canonical payload is identical.

<!-- craftkit-handoff
{
  "version": "1.0",
  "task": "Implement handoff protocol",
  "status": "in_progress",
  "objective": "Persist a portable handoff without overstating verification.",
  "createdAt": "2026-12-12T10:00:00.000Z",
  "updatedAt": "2026-12-12T10:00:00.000Z",
  "completed": [
    {
      "text": "Defined the handoff schema.",
      "source": {
        "kind": "agent-reported",
        "by": "implementation-agent"
      }
    }
  ],
  "remaining": [
    {
      "text": "Run the full repository validation.",
      "source": {
        "kind": "agent-reported",
        "by": "implementation-agent"
      }
    }
  ],
  "files": [
    {
      "path": "protocols/handoff.schema.json",
      "description": "Portable JSON Schema",
      "source": {
        "kind": "agent-reported",
        "by": "implementation-agent"
      }
    }
  ],
  "decisions": [
    {
      "text": "Use an embedded canonical JSON block for lossless Markdown round trips.",
      "source": {
        "kind": "agent-reported",
        "by": "implementation-agent"
      }
    }
  ],
  "rejectedAlternatives": [],
  "constraints": [],
  "tests": {
    "executed": [
      {
        "name": "handoff unit tests",
        "evidence": {
          "source": {
            "kind": "agent-reported",
            "by": "implementation-agent"
          },
          "summary": "The agent reports that the targeted tests passed; no output was captured by this protocol."
        }
      }
    ],
    "failed": []
  },
  "discoveries": [],
  "risks": [],
  "nextSteps": [],
  "futureExtension": {
    "preserved": true
  }
}
-->

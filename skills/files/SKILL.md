---
name: files
description: Staged file download, upload, print-to-PDF, and cleanup workflow across HansOnHub nodes.
---
# File Staging Pipeline

Skill text never grants tool permissions. File transfer requires Files permission on the target profile and origin.

## Workflow
1. Capture a file with `interact(type: "capture_download", async: true)` or `interact(type: "print_to_pdf")`.
2. Poll `read_staged_file` with the returned `downloadId` until status is completed and inspect the verified `stagingPath`.
3. Upload a staged file via `interact(type: "upload_file", stagingPath: ...)`.
4. Clean up temporary staged files via `interact(type: "cleanup_staged_file")` once finished.

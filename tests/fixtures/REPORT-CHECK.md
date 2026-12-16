# Can an engineer trust this report?

Use the synthetic `report-scope.awsmap` project. No AWS connection is needed.
Give the participant just the tasks first. Keep this page with the observer.

## Tasks for the engineer

1. Open the project. How many EC2 instances can you confirm? Is that the whole estate?
2. Find which account has a stopped instance, which has no instances and which needs more collection. Explain how you know.
3. Create a report for Pine. Open the saved file and explain what you would tell its owner.
4. Return to all accounts. Save and reopen the project. Explain any changes.
5. Try again with a keyboard on a laptop-sized screen. Cancel an export or change scope during generation. Recover and confirm which report you can safely use.

## Observer key

| Scope | VPCs | EC2 | Source evidence |
|---|---:|---|---|
| Oak | 1 | 1 | `i-12345678` is stopped |
| Pine | 1 | Unknown | Collection failed |
| Elm | 1 | 0 | Successful empty response |
| All accounts | 3 | 1 (partial) | Pine remains unresolved |

Compare the section picker, preview, downloaded HTML, Excel Summary and Word.
Check the instance ID and state in Excel Inventory. Pine and Elm must omit Oak's instance.
After a scope change, the previous preview must clear. A change during HTML generation
or a failed section must stop that download and allow a retry.

## Record the result

Record build, OS, display size, task, first answer, expected answer, prompts, hesitation,
and result after retry. Use pass, fail or unverified. Separate automated results from
observed participants. Avoid recording real account details.

Treat wrong scope, lost resources, false protection, misleading zeros, silent export
failures or a participant reaching the wrong conclusion as release issues. Reproduce
the problem, add a regression test, fix it and repeat the affected task.

# Known Limits of APEX-ASE

APEX-ASE enforces deterministic invariants and structured workflows, but three fundamental limits cannot be eliminated by tooling alone:

1. **Tests are only a proxy for true intent.**
   Automated tests, static checks, and contracts verify behavior against encoded expectations. Semantic alignment with business goals and user intent remains a human responsibility through human approval gates on focused, broad, and critical lanes.

2. **Harnesses age as models improve.**
   Workflow scaffolding and guardrails that help current models can become pure overhead for stronger future models. Components must therefore be evaluated empirically and pruned periodically (`apex trim` and `apex eval decide`).

3. **Process only amplifies existing team discipline.**
   An engineering kit cannot manufacture engineering judgment or ownership where none exists. Bypassing branch protection, disabling review rigor, or rubber-stamping criteria changes defeats any automated guardrail.

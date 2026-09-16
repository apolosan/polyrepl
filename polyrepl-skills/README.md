# polyrepl-skills - portable generalized behaviors

Every behavior the unsupervised learner generalized from this project's usage, as a
self-contained folder you can read, copy and ship:

```text
polyrepl-skills/
  index.json          manifest of everything below (relative paths only)
  <slug>/skill.py     the executable artifact
  <slug>/skill.json   self-describing metadata (params, stages, signature, requirements)
  <slug>/README.md    how to invoke it
```

## Use

```python
helpers.skills.list()                      # what exists (local + imported)
helpers.skills.run('<slug>', {...})        # invoke one
helpers.skills.export()                    # refresh this bundle from the store
helpers.skills.import_()                   # register anything shipped into this folder
```

## Distribute

Copy a `<slug>/` folder - or the whole `polyrepl-skills/` directory - into another project's
`polyrepl-skills/`. The next turn registers it automatically (no clustering, no database copy).
Set `POLYREPL_SKILLS_DIR` to relocate the bundle.

## Contents (0)


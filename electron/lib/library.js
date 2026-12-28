import fs from 'node:fs'
import path from 'node:path'
import { readJson, writeJsonAtomic } from './settings.js'

/** List of everything the app saved. Items: { id, kind, path, createdAt, duration?, width?, height?, projectId? } */
export class Library {
  constructor(file) {
    this.file = file
    const data = readJson(file, [])
    this.items = Array.isArray(data) ? data.filter((i) => i?.id && i?.path) : []
  }
  save() {
    writeJsonAtomic(this.file, this.items)
  }
  add(item) {
    this.items.unshift(item)
    this.save()
    return item
  }
  get(id) {
    return this.items.find((i) => i.id === id)
  }
  remove(id) {
    this.items = this.items.filter((i) => i.id !== id)
    this.save()
  }
  list(projectsDir) {
    return this.items.map((i) => {
      let size = null
      try {
        size = fs.statSync(i.path).size
      } catch {}
      const editable = Boolean(i.projectId && fs.existsSync(path.join(projectsDir, i.projectId, 'project.json')))
      return { ...i, name: path.basename(i.path), folder: path.dirname(i.path), size, missing: size === null, editable }
    })
  }
}

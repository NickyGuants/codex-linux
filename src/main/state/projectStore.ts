import path from "node:path";
import crypto from "node:crypto";
import { getAppDirs } from "./xdg.js";
import { readJsonFile, writeJsonFile } from "./jsonStore.js";
import type { PermissionMode, ProjectRecord, ProjectTrust } from "../../shared/ipc.js";

type ProjectFile = {
  activeProjectId: string | null;
  projects: ProjectRecord[];
};

export class ProjectStore {
  private readonly file = path.join(getAppDirs().config, "projects.json");
  private state: ProjectFile = { activeProjectId: null, projects: [] };

  async load(): Promise<void> {
    this.state = await readJsonFile<ProjectFile>(this.file, { activeProjectId: null, projects: [] });
  }

  list(): ProjectRecord[] {
    return [...this.state.projects].sort((a, b) => b.lastOpenedAt - a.lastOpenedAt);
  }

  active(): ProjectRecord | null {
    return this.state.projects.find((project) => project.id === this.state.activeProjectId) ?? null;
  }

  get(projectId: string): ProjectRecord {
    const project = this.state.projects.find((item) => item.id === projectId);
    if (!project) {
      throw new Error(`Unknown project ${projectId}`);
    }
    return project;
  }

  async addOrActivate(projectPath: string, trust: ProjectTrust = "untrusted"): Promise<ProjectRecord> {
    const normalized = path.resolve(projectPath);
    const now = Date.now();
    let project = this.state.projects.find((item) => item.path === normalized);
    if (project) {
      project.lastOpenedAt = now;
    } else {
      project = {
        id: crypto.createHash("sha256").update(normalized).digest("hex").slice(0, 16),
        name: path.basename(normalized) || normalized,
        path: normalized,
        lastOpenedAt: now,
        trust,
        permissionMode: "default"
      };
      this.state.projects.push(project);
    }
    this.state.activeProjectId = project.id;
    await this.save();
    return project;
  }

  async activate(projectId: string): Promise<ProjectRecord> {
    const project = this.get(projectId);
    project.lastOpenedAt = Date.now();
    this.state.activeProjectId = project.id;
    await this.save();
    return project;
  }

  async setTrust(projectId: string, trust: ProjectTrust): Promise<ProjectRecord> {
    const project = this.get(projectId);
    project.trust = trust;
    project.lastOpenedAt = Date.now();
    await this.save();
    return project;
  }

  async setPermission(projectId: string, permissionMode: PermissionMode): Promise<ProjectRecord> {
    const project = this.get(projectId);
    project.permissionMode = permissionMode;
    await this.save();
    return project;
  }

  private async save(): Promise<void> {
    await writeJsonFile(this.file, this.state);
  }
}

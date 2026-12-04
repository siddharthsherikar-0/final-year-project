import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { Group } from 'three';
import { ProjectMenu } from '@/components/editor/ProjectMenu';
import { useEditorStore } from '@/stores/useEditorStore';
import { createWorkingScene } from '@/editor/workingScene';
import { setEditorWorkingScene } from '@/editor/editorRuntime';

const service = vi.hoisted(() => ({
  listProjectSummaries: vi.fn(),
  openProjectAction: vi.fn(),
  saveProjectAction: vi.fn(),
}));

vi.mock('@/editor/projects/projectService', () => service);
vi.mock('@/editor/projects/glbExport', () => ({ exportAndDownload: vi.fn() }));
vi.mock('@/editor/projects/projectStore', () => ({
  isProjectStorageAvailable: () => true,
  deleteProject: vi.fn(),
}));

beforeEach(() => {
  vi.clearAllMocks();
  useEditorStore.getState().resetEditor();
  service.listProjectSummaries.mockResolvedValue([
    { id: 'saved-1', name: 'Saved project', updatedAt: Date.now(), createdAt: Date.now(), nodeCount: 1, textureCount: 0 },
  ]);
  service.openProjectAction.mockResolvedValue({ ok: true, projectId: 'saved-1' });
  service.saveProjectAction.mockResolvedValue({ ok: true, projectId: 'new-project' });
  setEditorWorkingScene(createWorkingScene(new Group()));
});

describe('ProjectMenu unsaved changes', () => {
  it('passes the imported source reference into saves', async () => {
    const source = { modelId: 'model-1', modelName: 'Robot', fileUrl: '/robot.glb' };
    render(<ProjectMenu source={source} />);

    await act(async () => {
      fireEvent.click(screen.getByTestId('toolbar-project'));
      await Promise.resolve();
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('project-save'));
      await Promise.resolve();
    });

    expect(service.saveProjectAction).toHaveBeenCalledWith('Untitled', null, source);
  });

  it('asks before replacing dirty work and opens only after confirmation', async () => {
    useEditorStore.getState().setDirty(true);
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<ProjectMenu source={{ modelId: 'model-1', modelName: 'Robot', fileUrl: '/robot.glb' }} />);

    await act(async () => {
      fireEvent.click(screen.getByTestId('toolbar-project'));
      await Promise.resolve();
    });
    const savedProject = await screen.findByText('Saved project');
    await act(async () => {
      fireEvent.click(savedProject);
      await Promise.resolve();
    });

    expect(confirm).toHaveBeenCalledWith('You have unsaved changes. Open this project and discard them?');
    expect(service.openProjectAction).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    await act(async () => {
      fireEvent.click(savedProject);
      await Promise.resolve();
    });
    expect(service.openProjectAction).toHaveBeenCalledWith('saved-1', {
      modelId: 'model-1',
      modelName: 'Robot',
      fileUrl: '/robot.glb',
    });
  });
});

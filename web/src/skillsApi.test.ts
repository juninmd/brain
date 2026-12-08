import {describe, expect, it} from 'vitest';
import {SKILL_TEMPLATE, previewFrontmatter, skillBody} from './skillsApi';

describe('skills', () => {
  it('lê o frontmatter e o corpo', () => {
    const md = '---\nname: checar-backup\ndescription: "Use quando perguntarem do backup."\n---\n\n# Checar\npasso 1\n';
    expect(previewFrontmatter(md)).toEqual({name: 'checar-backup', description: 'Use quando perguntarem do backup.'});
    expect(skillBody(md)).toBe('# Checar\npasso 1');
    expect(previewFrontmatter('sem frontmatter')).toBeNull();
  });

  it('o modelo já vem com frontmatter válido', () => {
    expect(previewFrontmatter(SKILL_TEMPLATE)?.name).toBe('minha-skill');
  });
});

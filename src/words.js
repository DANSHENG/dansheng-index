// What an exam paper is called. The collectors and the classifier build on this
// one list, so a name that one of them accepts is not dropped by the next.
// 「思考题」「参考题」「试题库」 are exercises, not papers.
export const QUESTIONS = '试卷|考卷|真题|考试题|试题(?!库)|(?<![思参])考题|[历往]年[题卷]';
export const PAPER = `期[中末终]|半期考|段考|阶段性考试|小测|测验|检测卷|课堂测试|随堂测|(?<![a-z])quiz(?:zes)?(?![a-z])|(?<![a-z])[A-F]\\s*卷|${QUESTIONS}`;

// Notes, review material and guides.
export const NOTES = '笔记|攻略|名词解释|辅导(?!员)|复习|讲义|考点|知识点|重点|提纲|总结|归纳|整理|速查|速成|突击|小抄|必背|背诵|心得|经验分享|错题|思维导图|公式(?:表|汇总|小结|大全)|(?<![a-z])(?:cheat[-_ ]?sheets?|notes?|review|study[-_ ]guide)(?![a-z])';

// Everything else a course leaves behind.
export const LAB = '实验(?!班|动物)|上机(?!考|测|试)|大作业|课程(?:设计|项目)|(?<![a-z])(?:(?:data|bomb|attack|cache|shell|malloc|flow|link|perf|proxy|arch|git|stack|buf)?labs?|projects?|pj)(?![a-z])';
export const HOMEWORK = '作业|习题|练习|例题|思考题|题库|题集|(?<![a-z])(?:homeworks?|hw|assignments?|exercises?|problem[-_ ]?sets?)(?![a-z])';
export const SLIDES = '课件|板书|绪论|(?<![a-z])(?:slides?|lectures?|ppt|powerpoint|handouts?)(?![a-z])';

// A talk that a student gave in class.
export const TALK = '(?<![a-z])pre(?![a-z-])|展示|汇报';

const MATERIALS = [['notes', NOTES], ['lab', LAB], ['homework', HOMEWORK], ['slides', SLIDES]]
  .map(([kind, words]) => [kind, new RegExp(words, 'i')]);

/** Kinds that are not papers, in the order in which a name is read. */
export const MATERIAL_KINDS = MATERIALS.map(([kind]) => kind);

/** What a file name says the file is, if it is not a paper. */
export function materialOf(name) {
  return MATERIALS.find(([, pattern]) => pattern.test(name))?.[0]
    ?? (/\.pptx?$/i.test(name) || /^(?:第\s*[一二三四五六七八九十\d]+\s*[章讲]|(?:chapter|chap|lecture|lec)[-_ .]?\d+).*\.pdf$/i.test(name) ? 'slides' : undefined);
}

# 复旦往年题索引

按课程查找网上公开的复旦往年试卷、回忆题和答案：<https://dansheng.github.io/dansheng-index/>

这里只有链接、分类和出处，**不存放任何试卷**。文件属于原作者，权利状态以来源为准。课程、年份和类型按文件名自动整理，没有逐份核对。学生自己做的，和学校官方没有关系。

希望移除某个链接，或者发现分类有误，请开一个 [Issue](https://github.com/DANSHENG/dansheng-index/issues)。

## 数据文件

`https://dansheng.github.io/dansheng-index/v1/exams.json`，[旦生 App](https://dansheng.github.io/) 和网页读的是同一份。

```json
{
  "version": 1,
  "generatedAt": "2026-12-24T00:00:00.000Z",
  "sources": [{ "id": "fdu-sharing", "name": "FDU Sharing", "url": "https://github.com/victkk/FDU-Sharing" }],
  "exams": [{
    "id": "44f9e7589d4dfb22fda5",
    "course": "并行分布式计算",
    "title": "2025 期末",
    "year": 2025,
    "exam": "final",
    "kind": "exam",
    "links": [{ "source": "sds-notes", "page": "https://…", "file": "https://…", "format": "pdf", "size": 123456 }]
  }]
}
```

| 字段 | 含义 |
| --- | --- |
| `year`、`academicYear`、`semester` | 取自文件名；`semester` 是 `autumn`、`spring`、`summer`。没写就没有这个字段 |
| `exam` | `midterm` 期中、`final` 期末，看不出来就没有 |
| `kind` | `exam` 试卷、`answer` 答案、`recollection` 回忆题、`mock` 模拟卷、`partial` 片段 |
| `teachers`、`initials` | 文件名里写明的教师姓名或缩写，不推断 |
| `links` | 同一份文件的各个出处，有直链的在前。`page` 是来源页，`file` 是文件直链；`archive` 是压缩包，`entry` 是包内路径；`scans` 是逐页的扫描图 |

可能增加新字段；含义要变时另开 `v2`，`v1` 保留。

## 更新

GitHub Actions 每周重新读取一次 GitHub 上的来源，抽查一部分链接，提交数据并发布。学校网站和博客不在 Actions 里读，需要时在本机更新。

需要 Node.js 24：

```powershell
npm ci
npm test
npm run update                      # 全部来源
npm run update -- --source torsor   # 某个来源
npm run update -- --github          # 只读 GitHub（Actions 用的）
npm run verify -- --limit 60        # 检查一部分链接，不带 --limit 就是全部
npm run build                       # 生成 dist/
```

`npm run discover` 用 GitHub 搜索找新的来源，关键词可以写在本机的 `targets.txt`（每行 `教师缩写 — 课程、课程`，不提交）。设 `GITHUB_TOKEN` 可以提高 GitHub 接口的配额，它只发给 `api.github.com`。

## 增加来源

在 `sources.json` 里加一项，公开仓库只要这几个字段：

```json
{ "id": "example", "label": "课程资料", "kind": "github", "repo": "owner/repo", "url": "https://github.com/owner/repo" }
```

只收公开、不用登录就能看的来源。网页来源遵守 robots.txt，要写明 `allowedHosts` 和 `pathPrefixes`。不收录树洞、旦课和其他需要账号的内容。

## 许可

代码按 [GPL-3.0-or-later](LICENSE) 发布。这不改变所链接的试卷和笔记各自的权利状态。

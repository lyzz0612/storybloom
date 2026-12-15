import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import AnalyticsPrivacyControls from "@/components/analytics/AnalyticsPrivacyControls";
import styles from "./TrustDocument.module.css";

export const metadata = pageMetadata({
  path: "/privacy",
  title: "隐私与数据说明 | StoryBloom",
  description: "了解 StoryBloom 如何保存账号资料、处理 AI 生成请求与管理访问分析。",
  image: "/gift-books/summer-pocket/cover.webp",
});

const DATA_ROWS = [
  {
    data: "创作输入",
    examples: "名字或昵称、故事想法、年龄段、语言、风格及你主动填写的个性化细节",
    use: "生成故事、插图与朗读内容",
    location: "发送到 StoryBloom 服务器，并由当前部署配置的 AI 服务处理",
  },
  {
    data: "当前设备资料",
    examples: "会话 Cookie、生成任务编号、偏好及公共资源缓存",
    use: "维持登录、恢复任务、减少重复下载",
    location: "当前设备的浏览器；不是个人作品的存储位置",
  },
  {
    data: "账户资料",
    examples: "用户名、密码散列、账户标识、会话和生成额度",
    use: "登录、读取本人资料和执行账户控制",
    location: "本站服务器上的数据库与私有文件目录（自托管）",
  },
  {
    data: "个人内容",
    examples: "灵感、故事、草稿、绘本、阅读进度、角色、照片和家庭录音",
    use: "跨设备查看、家庭角色复用、导出和删除",
    location: "自托管服务器的数据库与私有媒体目录",
  },
  {
    data: "防滥用信号",
    examples: "IP、账号和请求频率",
    use: "限制免费生成频率、阻止自动化滥用",
    location: "服务器会再组合散列后用于限流；不用于建立孩子画像",
  },
  {
    data: "客服内容",
    examples: "你主动发给在线客服的消息",
    use: "回复支持请求",
    location: "客服服务；登录本身不会打开客服",
  },
] as const;

const PROCESSORS = [
  ["自托管服务器", "账号、绘本、家庭角色与照片保存在部署方自己的服务器上，不经过第三方存储。"],
  ["已配置的 AI 服务", "处理故事、插图或朗读请求。文本和图片供应商会随部署配置及故障切换策略变化。"],
  ["小米 MiMo", "经单独授权，为每页视频旁白处理该角色的参考录音和本页文字。"],
  ["阿里云百炼", "处理既有百炼音色的状态查询和撤销，以及已配置的普通旁白。"],
  ["Vercel Analytics", "默认关闭；当前设备明确允许后，只统计公开内容页面的基础访问。"],
  ["Microsoft Clarity", "当前暂停接入，不加载会话回放脚本；页面保留全局遮罩标记作为未来重新评估时的安全默认。"],
  ["Tawk.to", "只有用户主动打开在线客服后才加载，处理用户在客服窗口中提交的内容。"],
] as const;

export default function PrivacyPage() {
  return (
    <main className={styles.page}>
      <nav className={styles.topbar} aria-label="页面导航">
        <Link className={styles.brand} href="/">
          StoryBloom
        </Link>
        <Link className={styles.backLink} href="/child-family-data">
          查看儿童与家庭数据说明 →
        </Link>
      </nav>

      <header className={styles.hero}>
        <p className={styles.eyebrow}>PRIVACY &amp; DATA</p>
        <h1>先说清楚，资料会去哪里</h1>
        <p className={styles.lead}>
          示例和礼物绘本可公开阅读。创作需要登录并联网，个人作品保存在本站服务器。
          使用 AI 生成时，必要的创作内容会交给当前配置的服务处理。
        </p>
      </header>

      <div className={styles.principles} aria-label="核心隐私原则">
        <article className={styles.principle}>
          <span>1</span>
          <h2>账号隔离</h2>
          <p>个人内容按账号管理。发布绘本只会将成品放入你的书架；只有你在绘本页主动设为公开后，它才会出现在首页。</p>
        </article>
        <article className={styles.principle}>
          <span>2</span>
          <h2>上传要由你触发</h2>
          <p>只上传已获授权的照片。选择现场照片并保存灵感时，照片会一并上传。</p>
        </article>
        <article className={styles.principle}>
          <span>3</span>
          <h2>控制不收费</h2>
          <p>导出与删除账号内容不占用生成额度。</p>
        </article>
      </div>

      <div className={styles.layout}>
        <nav className={styles.toc} aria-label="本页目录">
          <strong>本页目录</strong>
          <a href="#scope">说明范围</a>
          <a href="#data">收集与用途</a>
          <a href="#storage">存储与缓存</a>
          <a href="#ai">AI 处理</a>
          <a href="#analytics">分析与客服</a>
          <a href="#providers">服务处理方</a>
          <a href="#controls">导出与删除</a>
        </nav>

        <div className={styles.content}>
          <section className={styles.section} id="scope">
            <h2>这份说明覆盖什么</h2>
            <p>
              这是依据当前 StoryBloom 开源代码整理的产品数据说明，用来解释不同功能的数据流和已知边界。
              它不是法律意见、合规认证或对所有第三方服务留存策略的保证。
            </p>
            <div className={styles.warning}>
              <strong>部署状态按具体站点核实</strong>
              <p>
                服务器备份、保留周期及第三方模型配置由部署方管理。提交家庭资料前，请先向部署方确认。
              </p>
            </div>
          </section>

          <section className={styles.section} id="data">
            <h2>会处理哪些资料</h2>
            <p>
              实际处理内容取决于你使用的功能。普通创作、成长记录、家庭角色和家庭声音是彼此独立的操作。
            </p>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>资料类别</th>
                    <th>示例</th>
                    <th>用途</th>
                    <th>保存或处理位置</th>
                  </tr>
                </thead>
                <tbody>
                  {DATA_ROWS.map((row) => (
                    <tr key={row.data}>
                      <td>{row.data}</td>
                      <td>{row.examples}</td>
                      <td>{row.use}</td>
                      <td>{row.location}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className={styles.section} id="storage">
            <h2>账号记录与设备缓存</h2>
            <h3>当前设备</h3>
            <p>
              清除浏览器数据可能需要重新登录，且会丢失本次未保存的编辑和任务入口，但不会删除服务器上已保存的作品。
            </p>
            <h3>账号资料</h3>
            <p>
              在其他设备登录同一账号即可访问已保存的作品。删除操作会影响所有设备。草稿自动保存时请留意保存状态。
            </p>
            <div className={styles.callout}>
              <strong>照片有更严格的门槛</strong>
              <p>
                上传家庭角色照片前，界面要求确认相应授权。记录灵感时也请先确认你有权保存现场照片。
              </p>
            </div>
          </section>

          <section className={styles.section} id="ai">
            <h2>AI 生成并不是完全离线</h2>
            <ul>
              <li>故事想法、名字或昵称、年龄段、语言和你主动填写的细节会发送给服务器及当前配置的文本生成服务。</li>
              <li>为调试文本生成，本站管理员可查看每类最近 10 次请求的提示词、输入文字、模型回复和错误。这些记录可能包含家庭信息，不保存图片或录音原件。审计记录按新请求滚动淘汰，与作品分开保存。</li>
              <li>页面场景描述会发送给当前配置的图片生成服务；供应商可能随部署设置和故障切换而变化。</li>
              <li>灵感中的现场照片在服务器保存，生成故事时只引用记录文字，不发送现场照片。</li>
              <li>家庭角色照片是另一条私有流程：只有明确授权并主动上传、选择角色时，才可能作为绘图参考交给配置的图片服务处理。</li>
              <li>家庭声音复刻需要本人或监护人单独授权。生成绘本视频时，服务器会把已绑定的录音和每页文字发送给小米 MiMo，返回的旁白用于该视频。旧百炼录音须重新确认 MiMo 授权。</li>
            </ul>
            <p>
              请尽量使用昵称，并只填写生成故事真正需要的信息。不要在故事提示中加入证件号码、住址、学校班级、医疗记录或其他不必要的敏感资料。
            </p>
          </section>

          <section className={styles.section} id="analytics">
            <h2>分析、防滥用与客服</h2>
            <h3>访问分析</h3>
            <p>
              访问分析默认关闭。只有当前设备明确允许后，Vercel Analytics 才会记录隐私说明等公开内容页的基础访问；
              首页创作、成长记录、家庭角色、账户和登录页均通过路由白名单与事件 URL 过滤器阻止记录和发送。
              如果已在公开页加载分析脚本后通过站内链接进入敏感页面，脚本文件可能暂时保留到刷新页面，但自动追踪已关闭，敏感页面事件仍会被过滤。
              Microsoft Clarity 会话回放目前暂停接入，不会因为环境变量存在而加载。
            </p>
            <div id="analytics-controls" className={styles.callout}>
              <strong>当前设备的访问分析选择</strong>
              <p>拒绝或尚未选择都不会影响绘本生成、登录、私有云、下载、分享或客服功能。</p>
              <AnalyticsPrivacyControls />
            </div>
            <h3>防滥用</h3>
            <p>
              服务器根据请求和账号信息控制频率与额度，不用于推断孩子性格、能力或兴趣画像。
            </p>
            <h3>在线客服</h3>
            <p>
              Tawk.to 不会在页面打开时自动加载；只有用户主动打开在线客服后才加载。
              请不要在客服消息中发送儿童真实照片、声音样本、登录链接、访问令牌或其他不必要的私密资料。
            </p>
          </section>

          <section className={styles.section} id="providers">
            <h2>可能参与处理的服务</h2>
            <p>只有在对应功能被启用或用户主动使用时，相关服务才会参与。不同自托管部署可能更换或停用这些服务。</p>
            <div className={styles.tableWrap}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>服务</th>
                    <th>当前代码中的用途与边界</th>
                  </tr>
                </thead>
                <tbody>
                  {PROCESSORS.map(([name, purpose]) => (
                    <tr key={name}>
                      <td>{name}</td>
                      <td>{purpose}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>

          <section className={styles.section} id="controls">
            <h2>查看、导出与删除</h2>
            <ul>
              <li>在“我的 → 设置”导出账号资料与媒体文件，下载后请妥善保管。</li>
              <li>可分别管理各类内容，也可以在设置中确认删除全部个人内容。账号本身保留。</li>
              <li>退出登录不会删除已保存的作品。</li>
              <li>这些数据控制入口不收费，也不应被剩余生成次数阻挡。</li>
            </ul>
            <p>
              StoryBloom 管理范围内的删除不能保证同步删除第三方已经依法或按其配置保留的安全日志，
              也不能删除分享接收者自行保存的副本。家庭声音等外部服务资源的清理还可能需要异步完成。
            </p>
            <div className={styles.actions}>
              <Link className={styles.primaryAction} href="/inspirations">
                管理我的灵感
              </Link>
              <Link className={styles.secondaryAction} href="/me/settings">
                打开数据与隐私设置
              </Link>
              <Link className={styles.secondaryAction} href="/child-family-data">
                阅读儿童与家庭数据说明
              </Link>
            </div>
          </section>
        </div>
      </div>

      <aside className={styles.statusNote}>
        <strong>关于后续更新</strong>
        <p>
          当数据流、第三方服务、分析范围或云端部署状态发生实质变化时，这份说明应随代码一起更新；
          已验证和仍待人工终验的部分会分开说明，不会把代码实现本身等同于所有部署都已完成生产验证。
        </p>
      </aside>
    </main>
  );
}

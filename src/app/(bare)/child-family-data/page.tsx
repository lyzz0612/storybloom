import { pageMetadata } from "@/lib/seo";
import Link from "next/link";
import styles from "../privacy/TrustDocument.module.css";

export const metadata = pageMetadata({
  path: "/child-family-data",
  title: "儿童与家庭数据说明 | StoryBloom",
  description: "面向家长与监护人说明 StoryBloom 中儿童故事、成长照片、家庭角色、声音和云端档案的边界。",
  image: "/gift-books/summer-pocket/cover.webp",
});

export default function ChildFamilyDataPage() {
  return (
    <main className={styles.page}>
      <nav className={styles.topbar} aria-label="页面导航">
        <Link className={styles.brand} href="/">
          StoryBloom
        </Link>
        <Link className={styles.backLink} href="/privacy">
          查看完整隐私与数据说明 →
        </Link>
      </nav>

      <header className={styles.hero}>
        <p className={styles.eyebrow}>CHILD &amp; FAMILY DATA</p>
        <h1>孩子是故事的主角，不是行为画像</h1>
        <p className={styles.lead}>
          涉及真实成长经历、照片、声音和家庭关系的功能，应由家长或监护人决定是否使用。
          StoryBloom 不把登录当作同意，也不应根据儿童内容推断心理状态、能力标签或长期性格档案。
        </p>
        <p className={styles.updated}>面向家长与监护人</p>
      </header>

      <div className={styles.principles} aria-label="家庭资料原则">
        <article className={styles.principle}>
          <span>1</span>
          <h2>家长决定</h2>
          <p>照片、声音和私有云资料必须由成年人主动选择，不能因为孩子完成创作或账户登录而静默上传。</p>
        </article>
        <article className={styles.principle}>
          <span>2</span>
          <h2>只用必要资料</h2>
          <p>优先使用昵称和最少细节，不需要填写学校、地址、证件、健康或固定行程信息。</p>
        </article>
        <article className={styles.principle}>
          <span>3</span>
          <h2>随时带走或删除</h2>
          <p>可在账号设置中导出和删除个人内容，不占用生成额度。</p>
        </article>
      </div>

      <div className={styles.layout}>
        <nav className={styles.toc} aria-label="本页目录">
          <strong>给家长的目录</strong>
          <a href="#roles">谁来操作</a>
          <a href="#flows">五条数据路径</a>
          <a href="#photos">照片</a>
          <a href="#voice">声音</a>
          <a href="#cloud">私有云</a>
          <a href="#limits">明确不做</a>
          <a href="#checklist">家长检查清单</a>
        </nav>

        <div className={styles.content}>
          <section className={styles.section} id="roles">
            <h2>谁应该操作这些功能</h2>
            <p>
              普通绘本可以由家庭共同创作；涉及真实儿童资料时，应由家长、法定监护人或得到明确授权的成年人负责输入、确认、分享和删除。
              StoryBloom 当前不是面向儿童的开放式 AI 聊天工具，也不应替代家长对事实和内容的判断。
            </p>
            <div className={styles.callout}>
              <strong>账号同步与照片授权</strong>
              <p>
                保存灵感时，所选照片会一起上传到本站服务器。请事先确认有权保存这些照片。家庭声音需单独授权。
              </p>
            </div>
          </section>

          <section className={styles.section} id="flows">
            <h2>五条数据路径要分开理解</h2>
            <ol>
              <li>
                <strong>故事创作：</strong>登录后可直接写故事，或将灵感文字交给服务器及配置的 AI 服务生成故事。
              </li>
              <li>
                <strong>灵感：</strong>日期、家长备注和现场照片保存在服务器。故事与灵感独立保存。
              </li>
              <li>
                <strong>家庭角色：</strong>需要登录。真实照片只有在明确确认本人或监护人授权后才上传到家庭私有空间。
              </li>
              <li>
                <strong>家庭声音：</strong>需要单独授权。生成视频旁白时，服务器会将已绑定的录音和每页文字发送给小米 MiMo。
              </li>
              <li>
                <strong>草稿与绘本：</strong>草稿可反复修改，发布的绘本仅在本人书架中可见。
              </li>
            </ol>
            <p>
              编辑、保存与生成均需要联网。请在离开编辑器前确认内容已保存。
            </p>
          </section>

          <section className={styles.section} id="photos">
            <h2>儿童和家庭照片</h2>
            <h3>成长现场照片</h3>
            <p>
              保存灵感时，现场照片会上传至服务器并转换为 WebP，供家庭回看。它们不会随灵感文字发给故事生成接口。
            </p>
            <h3>家庭角色照片</h3>
            <p>
              角色照片是单独的登录流程。用户必须确认自己是照片中的本人或其监护人、已经获得明确授权，
              才能保存至私有空间。若随后主动把该角色用于绘本，相关照片或生成的卡通参考可能交给配置的图片服务处理。
            </p>
            <div className={styles.warning}>
              <strong>请避免上传这些内容</strong>
              <p>
                身份证件、校牌、住址门牌、医疗文件、裸露或私密场景，以及包含未获授权第三人的照片。
                上传前应裁掉不需要的背景和可识别信息。
              </p>
            </div>
          </section>

          <section className={styles.section} id="voice">
            <h2>真实声音与家庭旁白</h2>
            <p>
              家庭声音复刻与普通浏览器朗读是两条不同流程。复刻流程要求录制 10–60 秒声音，
              明确确认这是本人声音或已取得声音本人／监护人的授权，然后把样本保存到私有空间。每次生成视频旁白时，已授权的样本随本页文字发送给小米 MiMo。
            </p>
            <ul>
              <li>登录不会启动录音或上传声音。</li>
              <li>家庭声音只在用户主动选择相应家庭角色旁白时使用。</li>
              <li>删除会清理 StoryBloom 管理的样本和绑定记录，并尝试清理外部声音资源；外部清理可能异步完成。</li>
              <li>普通绘本朗读会将本页文字提交给配置的语音服务，不需要创建真实声音副本。</li>
            </ul>
          </section>

          <section className={styles.section} id="cloud">
            <h2>同一账号跨设备同步</h2>
            <p>
              登录同一账号可以在不同设备查看服务器上保存的内容。删除账号内容会影响所有设备，清理浏览器缓存不会删除服务器资料。
            </p>
          </section>


          <section className={styles.section} id="limits">
            <h2>StoryBloom 明确不应做什么</h2>
            <ul>
              <li>不根据故事、成长记录或照片给孩子建立心理、能力、性格或风险评分。</li>
              <li>不把登录、阅读或创作视为照片和真实声音的处理同意。</li>
              <li>不把家庭资料公开成可分享的链接。</li>
              <li>不让 AI 自动判定真实家庭事实；家长输入和确认应当优先。</li>
              <li>不把隐私控制、导出和删除作为付费权益。</li>
            </ul>
            <p>
              当前访问分析默认关闭，并只在明确允许后记录公开内容页；家庭、成长、创作、账户、登录和分享页面不会记录或发送访问事件。
              从公开页站内跳转时，已加载的 Vercel 脚本文件可能暂时保留，但自动追踪和事件过滤仍会阻止敏感页记录；Microsoft Clarity 会话回放也已暂停。
            </p>
          </section>

          <section className={styles.section} id="checklist">
            <h2>家长使用前检查清单</h2>
            <ol>
              <li>优先使用孩子昵称，只写完成故事需要的事实。</li>
              <li>确认照片和声音中的每个人都已授权，尤其是其他儿童。</li>
              <li>定期从“我的 → 设置”导出 ZIP 作为备份，妥善保管导出的文件。</li>
              <li>不再需要时，检查服务器上的资料、家庭声音资源和自己下载的副本。</li>
            </ol>
            <div className={styles.actions}>
              <Link className={styles.primaryAction} href="/me/settings">
                管理数据与删除
              </Link>
              <Link className={styles.secondaryAction} href="/privacy">
                查看完整隐私说明
              </Link>
            </div>
          </section>
        </div>
      </div>

      <aside className={styles.statusNote}>
        <strong>这不是法律合规认证</strong>
        <p>
          家庭数据要求会随使用地区、部署者和第三方服务配置而不同。部署者需要自行完成适用法律评估、
          供应商配置、敏感页面分析隔离和生产安全验收。
        </p>
      </aside>
    </main>
  );
}

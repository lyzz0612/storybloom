export default function Footer() {
  return (
    <footer className="site-footer">
      <div className="footer-inner">
        <span className="footer-text">
          {new Date().getFullYear()}&copy; StoryBloom
        </span>
      </div>
    </footer>
  );
}

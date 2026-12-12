import { createUser, findUserByUsername } from "@/lib/auth/users";
import { signIn } from "@/lib/auth/session";
import { publishBook } from "@/lib/books/book-store";

const PNG =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==";

async function main() {
  let user = findUserByUsername("family");
  if (!user) {
    user = await createUser({
      username: "family",
      password: "family-pass-123",
      displayName: "验证家庭",
    });
  }

  const pages = [
    { kind: "cover" as const, page: 0, text: "小满的鞋带", imageUrl: PNG },
    { kind: "inner" as const, page: 1, text: "小满蹲下来，先把两只鞋带拉得一样长。", imageUrl: PNG },
    { kind: "inner" as const, page: 2, text: "她做了一个小兔耳朵，绕过去，再从洞里钻出来。" },
    { kind: "inner" as const, page: 3, text: "第一次没系紧，走两步就散了。" },
    { kind: "inner" as const, page: 4, text: "她又试了一次，这次蝴蝶结稳稳地停住了。" },
    { kind: "back" as const, page: 5, text: "明天，她想教弟弟一起系鞋带。" },
  ];

  const book = await publishBook(user.id, {
    title: "小满的鞋带（导出测试）",
    style: "watercolor",
    pages,
    characters: [
      { name: "小满", role: "child", appearance: "五岁，短发，蓝色连衣裙" },
    ],
  });

  const session = await signIn("family", "family-pass-123");
  console.log(JSON.stringify({ token: session?.token, bookId: book.id }));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});

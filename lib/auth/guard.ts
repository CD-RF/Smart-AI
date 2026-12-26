import { redirect } from "next/navigation";
import { getCurrentUser, type PublicUser } from "./session";

/**
 * 需要登录才能进入的页面在服务端调用：未登录时跳转到登录页，登录成功后回到 next。
 * 数据库不可用时 getCurrentUser 按未登录处理，因此同样要求重新登录（不放开访问）。
 */
export async function requirePageUser(next = "/"): Promise<PublicUser> {
  const user = await getCurrentUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(next)}`);
  return user;
}

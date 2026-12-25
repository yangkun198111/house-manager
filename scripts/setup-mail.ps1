param([switch]$Check)
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Windows.Forms
Add-Type -AssemblyName System.Drawing
[Windows.Forms.Application]::EnableVisualStyles()
$form = New-Object Windows.Forms.Form
$form.Text = '房管家 · 发件邮箱设置'
$form.ClientSize = New-Object Drawing.Size(470,355)
$form.StartPosition = 'CenterScreen'
$form.FormBorderStyle = 'FixedDialog'
$form.MaximizeBox = $false
$form.Font = New-Object Drawing.Font('Microsoft YaHei UI',10)
function New-MailControl($type,$text,$top,$height){
 $item=New-Object "Windows.Forms.$type"
 $item.Text=$text
 $item.SetBounds(22,$top,425,$height)
 $form.Controls.Add($item)
 return $item
}
$null=New-MailControl Label '发件邮箱（QQ、163、Gmail、Hotmail / Outlook）' 16 24
$userBox=New-MailControl TextBox '' 44 30
$hint=New-MailControl Label 'QQ、163 请使用 SMTP 授权码，Gmail 请使用应用密码。' 85 46
$secretBox=New-MailControl TextBox '' 132 30
$secretBox.UseSystemPasswordChar=$true
$null=New-MailControl Label '仅验证登录，不发邮件。成功后凭据将由当前 Windows 用户加密保存，房管家自动启用。请勿输入网页登录密码。' 173 58
$submit=New-MailControl Button '验证并保存' 235 40
$status=New-MailControl Label '' 287 60
$userBox.Add_TextChanged({
 $secretBox.Clear()
 if($userBox.Text.Trim() -match '@(hotmail|outlook)\.com$'){$hint.Text='请输入具有 SMTP.Send 权限的 OAuth2 访问令牌。过期后需重新配置。'}
 elseif($userBox.Text.Trim() -match '@gmail\.com$'){$hint.Text='请输入 Google 账号生成的 16 位应用密码。'}
 else{$hint.Text='QQ、163 请使用 SMTP 授权码，Gmail 请使用应用密码。'}
})
$submit.Add_Click({
 if($userBox.Text.Trim() -notmatch '^[^@\s]+@(qq|163|gmail|hotmail|outlook)\.com$' -or !$secretBox.Text.Trim()){
  $status.Text='请填写支持的邮箱地址与对应授权凭据。'
  return
 }
 $submit.Enabled=$false
 $status.Text='正在验证发件服务器，请稍候…'
 $form.Refresh()
 try{
  $start=New-Object Diagnostics.ProcessStartInfo
  $start.FileName=(Get-Command node.exe).Source
  $start.WorkingDirectory=Split-Path -Parent $PSScriptRoot
  $start.Arguments='scripts/windows-mail.js'
  $start.CreateNoWindow=$true
  $start.UseShellExecute=$false
  $start.RedirectStandardInput=$true
  $process=[Diagnostics.Process]::Start($start)
  $payload=[Text.Encoding]::UTF8.GetBytes((@{user=$userBox.Text;secret=$secretBox.Text}|ConvertTo-Json -Compress))
  $process.StandardInput.BaseStream.Write($payload,0,$payload.Length)
  $process.StandardInput.Close()
  $secretBox.Clear()
  $process.WaitForExit()
  if($process.ExitCode -eq 0){
   $status.Text='验证成功，已加密保存。请返回房管家点击“发送验证码”。'
   $status.ForeColor=[Drawing.Color]::DarkGreen
  }elseif($process.ExitCode -eq 2){$status.Text='授权失败，请检查 SMTP 服务是否开启、授权码或令牌是否正确。'}
  else{$status.Text='配置失败，请检查网络、Node.js、Nodemailer 和本地写入权限。'}
 }catch{$status.Text='无法启动验证程序，请检查 Node.js 环境。'}
 finally{$submit.Enabled=$true}
})
$form.AcceptButton=$submit
if(!$Check){[void]$form.ShowDialog()}
$form.Dispose()
